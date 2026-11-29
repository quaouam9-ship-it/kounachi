/**
 * Tests d'isolation de bout en bout via l'API Supabase (PostgREST + JWT réels),
 * exactement comme l'application y accède.
 *
 * Prérequis : une instance Supabase de TEST (ex. `npx supabase start`) et un
 * fichier .env.test.local avec NEXT_PUBLIC_SUPABASE_URL,
 * NEXT_PUBLIC_SUPABASE_ANON_KEY et SUPABASE_SERVICE_ROLE_KEY.
 * Ne jamais lancer contre la base de production : le test crée et supprime
 * des utilisateurs.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_CATEGORY_NAMES } from "../src/lib/categories";
import {
  applyBankNotification,
  handleIngest,
  issueBankToken,
  revokeBankToken,
  saveBankSettings,
  submitPastedSms,
} from "../src/lib/bank-sms";
import { recordDaretPayment, removeDaret, setRoundClosed, updateDaret } from "../src/lib/daret";
import { moveGoalMoney } from "../src/lib/savings";
import { recordOffAccountRepayment, removeOffAccountRepayment } from "../src/lib/loans";
import { localDate } from "../src/lib/format";
import { DICTS, fmt } from "../src/lib/i18n/dict";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const configured = Boolean(url && anonKey && serviceKey);

type TestUser = { id: string; client: SupabaseClient };

describe.skipIf(!configured)("isolation stricte entre utilisateurs", () => {
  const opts = { auth: { persistSession: false, autoRefreshToken: false } };
  const admin = configured ? createClient(url!, serviceKey!, opts) : (null as never);
  let me: TestUser;
  let mom: TestUser;
  let myAccountId: string;
  let myConversationId: string;

  async function makeUser(label: string): Promise<TestUser> {
    const email = `isolation-${label}-${randomUUID()}@test.local`;
    const password = randomBytes(24).toString("base64url");
    const { data, error } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { display_name: label },
    });
    if (error) throw error;
    const client = createClient(url!, anonKey!, opts);
    const { error: signInError } = await client.auth.signInWithPassword({ email, password });
    if (signInError) throw signInError;
    return { id: data.user.id, client };
  }

  beforeAll(async () => {
    me = await makeUser("moi");
    mom = await makeUser("maman");

    const acc = await me.client
      .from("accounts")
      .insert({ user_id: me.id, name: "Mon compte", opening_balance: 1000 })
      .select("id")
      .single();
    expect(acc.error).toBeNull();
    myAccountId = acc.data!.id;

    const tx = await me.client
      .from("transactions")
      .insert({ user_id: me.id, account_id: myAccountId, kind: "expense", amount: 12.3 });
    expect(tx.error).toBeNull();

    const conv = await me.client
      .from("ai_conversations")
      .insert({ user_id: me.id, title: "Privé" })
      .select("id")
      .single();
    myConversationId = conv.data!.id;
    await me.client
      .from("ai_messages")
      .insert({ user_id: me.id, conversation_id: myConversationId, role: "user", content: "secret" });
  });

  afterAll(async () => {
    for (const u of [me, mom]) if (u) await admin.auth.admin.deleteUser(u.id);
  });

  const privateTables = [
    "accounts", "categories", "transactions", "budgets", "goals", "darets", "daret_rounds", "debts",
    "bank_notifications", "bank_sync_settings", "monthly_flows", "category_budgets", "category_spending_summary",
    "debt_offaccount_repayments",
    "ai_conversations", "ai_messages", "profiles", "user_settings",
  ];

  it.each(privateTables)("maman ne lit aucune ligne de moi dans %s", async (table) => {
    const { data, error } = await mom.client.from(table).select("user_id");
    expect(error).toBeNull();
    expect((data ?? []).every((r) => r.user_id === mom.id)).toBe(true);
  });

  it("maman ne peut pas lire mon compte même en connaissant son id", async () => {
    const { data } = await mom.client.from("accounts").select("*").eq("id", myAccountId);
    expect(data).toEqual([]);
  });

  it("maman ne peut pas modifier mon compte", async () => {
    const { data } = await mom.client
      .from("accounts").update({ name: "piraté" }).eq("id", myAccountId).select();
    expect(data).toEqual([]);
    const { data: mine } = await me.client.from("accounts").select("name").eq("id", myAccountId).single();
    expect(mine!.name).toBe("Mon compte");
  });

  it("maman ne peut pas supprimer mes transactions", async () => {
    await mom.client.from("transactions").delete().eq("user_id", me.id);
    const { count } = await me.client
      .from("transactions").select("*", { count: "exact", head: true });
    expect(count).toBe(1);
  });

  it("maman ne peut pas écrire au nom de moi", async () => {
    const { error } = await mom.client.from("accounts").insert({ user_id: me.id, name: "injecté" });
    expect(error?.code).toBe("42501");
  });

  it("maman ne peut pas rattacher une transaction à mon compte", async () => {
    const { error } = await mom.client
      .from("transactions")
      .insert({ user_id: mom.id, account_id: myAccountId, kind: "income", amount: 1 });
    expect(error?.code).toBe("23503");
  });

  it("maman ne peut pas écrire dans ma conversation IA", async () => {
    const { error } = await mom.client.from("ai_messages").insert({
      user_id: mom.id, conversation_id: myConversationId, role: "user", content: "x",
    });
    expect(error?.code).toBe("23503");
  });

  it("un visiteur non connecté n'a accès à rien", async () => {
    const anon = createClient(url!, anonKey!, opts);
    const { data, error } = await anon.from("transactions").select("*");
    expect(error !== null || (data ?? []).length === 0).toBe(true);
  });

  // --- Édition, archivage, catégories (lot A) ---------------------------------
  it("maman ne peut ni renommer ni masquer mes catégories", async () => {
    const { data } = await mom.client
      .from("categories").update({ name: "piraté", hidden: true }).eq("user_id", me.id).select();
    expect(data).toEqual([]);
    const { data: mine } = await me.client.from("categories").select("name, hidden").eq("key", "groceries").single();
    expect(mine).toEqual({ name: "Courses & hanout", hidden: false });
  });

  it("personne ne peut modifier la clé ou le type d'une catégorie", async () => {
    const { error: keyError } = await me.client.from("categories").update({ key: "salary" }).eq("key", "groceries");
    expect(keyError?.code).toBe("42501");
    const { error: kindError } = await me.client.from("categories").update({ kind: "income" }).eq("key", "groceries");
    expect(kindError?.code).toBe("42501");
  });

  it("maman ne peut pas archiver mon compte", async () => {
    const { data } = await mom.client.from("accounts").update({ archived: true }).eq("id", myAccountId).select();
    expect(data).toEqual([]);
  });

  it("une dépense ne peut pas recevoir une catégorie de revenu", async () => {
    const { data: salary } = await me.client.from("categories").select("id").eq("key", "salary").single();
    const { error } = await me.client
      .from("transactions")
      .insert({ user_id: me.id, account_id: myAccountId, kind: "expense", amount: 5, category_id: salary!.id });
    expect(error?.message).toContain("category_kind_mismatch");
  });

  it("aucune nouvelle opération dans un compte archivé", async () => {
    const { data: old } = await me.client
      .from("accounts").insert({ user_id: me.id, name: "Ancien", archived: true }).select("id").single();
    const { error } = await me.client
      .from("transactions").insert({ user_id: me.id, account_id: old!.id, kind: "expense", amount: 5 });
    expect(error?.message).toContain("account_archived");
  });

  // --- Modification d'une transaction (lot B) ---------------------------------
  it("je peux modifier ma transaction (montant, note, catégorie)", async () => {
    const { data: tx } = await me.client.from("transactions").select("id").eq("account_id", myAccountId).limit(1).single();
    const { data: groceries } = await me.client.from("categories").select("id").eq("key", "groceries").single();
    const { data, error } = await me.client
      .from("transactions")
      .update({ amount: 15.5, description: "corrigé", category_id: groceries!.id })
      .eq("id", tx!.id)
      .select("amount, description");
    expect(error).toBeNull();
    expect(data).toEqual([{ amount: 15.5, description: "corrigé" }]);
  });

  it("maman ne peut pas modifier ma transaction, même en connaissant son id", async () => {
    const { data: tx } = await me.client.from("transactions").select("id").eq("account_id", myAccountId).limit(1).single();
    const { data } = await mom.client.from("transactions").update({ amount: 1 }).eq("id", tx!.id).select();
    expect(data).toEqual([]);
    const { data: mine } = await me.client.from("transactions").select("amount").eq("id", tx!.id).single();
    expect(mine!.amount).toBe(15.5);
  });

  it("je ne peux pas déplacer ma transaction vers le compte ou la catégorie de maman", async () => {
    const { data: tx } = await me.client.from("transactions").select("id").eq("account_id", myAccountId).limit(1).single();
    const { data: momAccount } = await mom.client
      .from("accounts").insert({ user_id: mom.id, name: "Compte de maman" }).select("id").single();
    const { data: momCategory } = await mom.client.from("categories").select("id").eq("key", "groceries").single();
    const moveAccount = await me.client.from("transactions").update({ account_id: momAccount!.id }).eq("id", tx!.id);
    expect(moveAccount.error?.code).toBe("23503");
    const moveCategory = await me.client.from("transactions").update({ category_id: momCategory!.id }).eq("id", tx!.id);
    expect(moveCategory.error?.code).toBe("23503");
  });

  it("je ne peux pas changer le propriétaire de ma transaction", async () => {
    const { data: tx } = await me.client.from("transactions").select("id").eq("account_id", myAccountId).limit(1).single();
    const { error } = await me.client.from("transactions").update({ user_id: mom.id }).eq("id", tx!.id);
    expect(error).not.toBeNull();
  });

  // --- Comptes : modifier, archiver, désarchiver (lot C) -----------------------
  it("je peux modifier le nom, le type et le solde initial de mon compte", async () => {
    const { data, error } = await me.client
      .from("accounts")
      .update({ name: "Compte principal", type: "savings", opening_balance: 900 })
      .eq("id", myAccountId)
      .select("name, type, opening_balance");
    expect(error).toBeNull();
    expect(data).toEqual([{ name: "Compte principal", type: "savings", opening_balance: 900 }]);
  });

  it("la devise est refusée si le compte a des opérations, acceptée s'il est vide", async () => {
    const locked = await me.client.from("accounts").update({ currency: "EUR" }).eq("id", myAccountId);
    expect(locked.error?.message).toContain("account_currency_locked");
    const { data: empty } = await me.client
      .from("accounts").insert({ user_id: me.id, name: "Vide", currency: "MAD" }).select("id").single();
    const free = await me.client.from("accounts").update({ currency: "EUR" }).eq("id", empty!.id).select("currency");
    expect(free.error).toBeNull();
    expect(free.data).toEqual([{ currency: "EUR" }]);
  });

  it("je peux archiver puis désarchiver mon compte, sans toucher à ses opérations", async () => {
    const before = await me.client.from("transactions").select("id", { count: "exact", head: true }).eq("account_id", myAccountId);
    const archived = await me.client.from("accounts").update({ archived: true }).eq("id", myAccountId).select("archived");
    expect(archived.data).toEqual([{ archived: true }]);
    const restored = await me.client.from("accounts").update({ archived: false }).eq("id", myAccountId).select("archived");
    expect(restored.data).toEqual([{ archived: false }]);
    const after = await me.client.from("transactions").select("id", { count: "exact", head: true }).eq("account_id", myAccountId);
    expect(after.count).toBe(before.count);
  });

  it("maman ne peut ni désarchiver ni modifier le solde ou la devise de mon compte", async () => {
    await me.client.from("accounts").update({ archived: true }).eq("id", myAccountId);
    const { data } = await mom.client
      .from("accounts").update({ archived: false, opening_balance: 0, currency: "USD" }).eq("id", myAccountId).select();
    expect(data).toEqual([]);
    const { data: mine } = await me.client.from("accounts").select("archived, opening_balance, currency").eq("id", myAccountId).single();
    expect(mine).toEqual({ archived: true, opening_balance: 900, currency: "MAD" });
    await me.client.from("accounts").update({ archived: false }).eq("id", myAccountId);
  });

  // --- Catégories : créer, renommer, masquer (lot D) ----------------------------
  it("chaque catégorie par défaut d'un nouvel utilisateur porte le nom attendu pour sa clé", async () => {
    const { data } = await mom.client.from("categories").select("key, name").not("key", "is", null);
    expect(data!.length).toBe(21);
    for (const c of data!) expect(DEFAULT_CATEGORY_NAMES[c.key!]?.[0]).toBe(c.name);
  });

  it("je crée, renomme, masque et réaffiche ma catégorie", async () => {
    const created = await me.client
      .from("categories").insert({ user_id: me.id, name: "Cadeaux", kind: "expense" }).select("id").single();
    expect(created.error).toBeNull();
    const id = created.data!.id;
    const renamed = await me.client.from("categories").update({ name: "Cadeaux & fêtes" }).eq("id", id).select("name");
    expect(renamed.data).toEqual([{ name: "Cadeaux & fêtes" }]);
    const hidden = await me.client.from("categories").update({ hidden: true }).eq("id", id).select("hidden");
    expect(hidden.data).toEqual([{ hidden: true }]);
    const shown = await me.client.from("categories").update({ hidden: false }).eq("id", id).select("hidden");
    expect(shown.data).toEqual([{ hidden: false }]);
  });

  it("une catégorie au nom déjà pris (casse différente) est refusée", async () => {
    const { error } = await me.client.from("categories").insert({ user_id: me.id, name: "CADEAUX & FÊTES", kind: "expense" });
    expect(error?.code).toBe("23505");
  });

  it("daret : « Cotisation daret » renommée et masquée reste retrouvée par sa clé et utilisable", async () => {
    await me.client.from("categories").update({ name: "Ma tontine", hidden: true }).eq("key", "daret_contribution");
    // Même recherche que le Carnet (src/app/(app)/carnet/actions.ts) : par clé et type, pas par nom.
    const { data: found } = await me.client
      .from("categories").select("id, name, hidden").eq("key", "daret_contribution").eq("kind", "expense").maybeSingle();
    expect(found).toMatchObject({ name: "Ma tontine", hidden: true });
    const { error } = await me.client.from("transactions").insert({
      user_id: me.id, account_id: myAccountId, kind: "expense", amount: 500, category_id: found!.id,
      description: "Cotisation daret · test",
    });
    expect(error).toBeNull();
  });

  it("maman ne peut ni renommer ni masquer la catégorie que j'ai créée", async () => {
    const { data } = await mom.client
      .from("categories").update({ name: "piraté", hidden: true }).eq("name", "Cadeaux & fêtes").select();
    expect(data).toEqual([]);
    const { data: mine } = await me.client.from("categories").select("name, hidden").eq("name", "Cadeaux & fêtes").single();
    expect(mine).toEqual({ name: "Cadeaux & fêtes", hidden: false });
  });

  // --- Objectifs et dettes : modifier, clôturer, remboursements reliés (lot E) ---
  it("objectif : modifier, clôturer, rouvrir ; jamais plus de mis de côté que de visé", async () => {
    const { data: goal } = await me.client
      .from("goals").insert({ user_id: me.id, name: "Aïd", kind: "aid_adha", target_amount: 4000, saved_amount: 500 })
      .select("id").single();
    const edited = await me.client.from("goals").update({ name: "Aïd 2027", target_amount: 4500 }).eq("id", goal!.id).select("name, target_amount");
    expect(edited.data).toEqual([{ name: "Aïd 2027", target_amount: 4500 }]);
    const tooMuch = await me.client.from("goals").update({ saved_amount: 5000 }).eq("id", goal!.id);
    expect(tooMuch.error?.code).toBe("23514");
    const kind = await me.client.from("goals").update({ kind: "ramadan" }).eq("id", goal!.id);
    expect(kind.error?.code).toBe("42501");
    await me.client.from("goals").update({ closed_at: new Date().toISOString() }).eq("id", goal!.id);
    const add = await me.client.from("goals").update({ saved_amount: 600 }).eq("id", goal!.id);
    expect(add.error?.message).toContain("goal_closed");
    const reopened = await me.client.from("goals").update({ closed_at: null }).eq("id", goal!.id).select("closed_at");
    expect(reopened.data).toEqual([{ closed_at: null }]);
  });

  it("dette : le remboursement relié tient à jour le reste dû (création, modification, suppression)", async () => {
    const { data: debt } = await me.client
      .from("debts").insert({ user_id: me.id, person: "Hanout", direction: "i_owe", amount: 120 }).select("id").single();
    const paid = async () => (await me.client.from("debts").select("paid").eq("id", debt!.id).single()).data!.paid;
    const { data: tx } = await me.client
      .from("transactions")
      .insert({ user_id: me.id, account_id: myAccountId, kind: "expense", amount: 40, debt_id: debt!.id })
      .select("id").single();
    expect(await paid()).toBe(40);
    await me.client.from("transactions").update({ amount: 70 }).eq("id", tx!.id);
    expect(await paid()).toBe(70);
    const over = await me.client.from("transactions").update({ amount: 130 }).eq("id", tx!.id);
    expect(over.error?.message).toContain("debt_overpaid");
    const del = await me.client.from("debts").delete().eq("id", debt!.id);
    expect(del.error?.code).toBe("23503");
    await me.client.from("transactions").delete().eq("id", tx!.id);
    expect(await paid()).toBe(0);
  });

  it("dette clôturée : plus aucun remboursement ; maman ne peut ni relier ni rouvrir", async () => {
    const { data: debt } = await me.client
      .from("debts").insert({ user_id: me.id, person: "Cousin", direction: "owed_to_me", amount: 300 }).select("id").single();
    await me.client.from("debts").update({ closed_at: new Date().toISOString() }).eq("id", debt!.id);
    const repay = await me.client
      .from("transactions").insert({ user_id: me.id, account_id: myAccountId, kind: "income", amount: 10, debt_id: debt!.id });
    expect(repay.error?.message).toContain("debt_closed");
    const { data: momAccount } = await mom.client
      .from("accounts").insert({ user_id: mom.id, name: "Compte E" }).select("id").single();
    const link = await mom.client
      .from("transactions").insert({ user_id: mom.id, account_id: momAccount!.id, kind: "income", amount: 1, debt_id: debt!.id });
    expect(link.error?.code).toBe("23503");
    const reopen = await mom.client.from("debts").update({ closed_at: null }).eq("id", debt!.id).select();
    expect(reopen.data).toEqual([]);
  });

  // -------------------------------------------------------------------------
  // Lot F : daret ↔ opérations, via les mêmes fonctions que les Server Actions
  // -------------------------------------------------------------------------
  it("daret : cotisation partielle avec compte, solde sans compte, refus traduits sous le champ", async () => {
    const fr = DICTS.fr;
    const ar = DICTS.ar;
    const today = localDate();
    const { data: daret } = await me.client
      .from("darets")
      .insert({ user_id: me.id, name: "Voisines F", contribution: 100, members: 3, my_turn: 1, start_month: `${today.slice(0, 7)}-01` })
      .select("id").single();
    const { data: rounds } = await me.client
      .from("daret_rounds").select("id, round_no, pot_due").eq("daret_id", daret!.id).order("round_no");
    expect(rounds!.map((r) => r.round_no)).toEqual([1, 2, 3]);
    const [r1, r2] = rounds!;
    const roundOf = async (id: string) =>
      (await me.client.from("daret_rounds").select("contribution_paid, contribution_status, pot_received, pot_status").eq("id", id).single()).data!;
    const daretRow = async () =>
      (await me.client.from("darets").select("last_paid_month, received").eq("id", daret!.id).single()).data!;

    // 60 avec compte (chiffres arabes) : opération reliée, catégorie « Cotisation daret ».
    const partial = await recordDaretPayment(me.client, me.id, "contribution", { round_id: r1.id, amount: "٦٠", account_id: myAccountId }, fr, today);
    expect(partial).toEqual({ notice: fr.carnet.paymentSaved });
    const { data: linked } = await me.client
      .from("transactions").select("id, kind, amount, categories(key)").eq("daret_contribution_round_id", r1.id).single();
    expect(linked!.kind).toBe("expense");
    expect((linked!.categories as unknown as { key: string }).key).toBe("daret_contribution");
    expect(await roundOf(r1.id)).toMatchObject({ contribution_paid: 60, contribution_status: "partial" });
    expect((await daretRow()).last_paid_month).toBeNull();

    // Dépassement : refusé par la base, message arabe sous le champ « amount ».
    const over = await recordDaretPayment(me.client, me.id, "contribution", { round_id: r1.id, amount: "50", account_id: "" }, ar, today);
    expect(over).toEqual({ error: ar.errors.daretContributionOverpaid, field: "amount" });

    // Reste (40) sans compte : noté sur le tour, la daret suit.
    const rest = await recordDaretPayment(me.client, me.id, "contribution", { round_id: r1.id, amount: "40" }, fr, today);
    expect(rest).toEqual({ notice: fr.carnet.paidThisMonth });
    expect(await roundOf(r1.id)).toMatchObject({ contribution_paid: 100, contribution_status: "paid" });
    expect((await daretRow()).last_paid_month).toBe(`${today.slice(0, 7)}-01`);

    // Cagnotte hors de mon tour, puis sur mon tour.
    const wrongTurn = await recordDaretPayment(me.client, me.id, "pot", { round_id: r2.id, amount: "300", account_id: myAccountId }, fr, today);
    expect(wrongTurn).toEqual({ error: fr.errors.daretPotNotMyTurn, field: "amount" });
    const pot = await recordDaretPayment(me.client, me.id, "pot", { round_id: r1.id, amount: "300", account_id: myAccountId }, fr, today);
    expect(pot).toEqual({ notice: fr.carnet.received });
    expect(await roundOf(r1.id)).toMatchObject({ pot_received: 300, pot_status: "received" });
    expect((await daretRow()).received).toBe(true);

    // Conditions verrouillées dès qu'un paiement existe.
    const terms = await updateDaret(me.client, me.id, { id: daret!.id, name: "Voisines F", contribution: "200" }, fr);
    expect(terms).toEqual({ error: fr.errors.daretTermsLocked, field: "contribution" });
    // Suppression refusée : des opérations y sont reliées (RESTRICT).
    expect(await removeDaret(me.client, me.id, daret!.id, fr)).toEqual({ error: fr.errors.daretHasPayments });
  });

  it("daret : modifier ou supprimer une opération reliée depuis l'historique resynchronise le tour", async () => {
    const today = localDate();
    const { data: daret } = await me.client.from("darets").select("id").eq("name", "Voisines F").single();
    const { data: r1 } = await me.client
      .from("daret_rounds").select("id").eq("daret_id", daret!.id).eq("round_no", 1).single();
    const { data: tx } = await me.client
      .from("transactions").select("id").eq("daret_contribution_round_id", r1!.id).single();
    const paid = async () =>
      (await me.client.from("daret_rounds").select("contribution_paid").eq("id", r1!.id).single()).data!.contribution_paid;

    // Lot B : modifier le montant (60 → 50) ; le tour suit (90 au lieu de 100).
    await me.client.from("transactions").update({ amount: 50 }).eq("id", tx!.id);
    expect(await paid()).toBe(90);
    // Changer le sens d'une cotisation reliée est refusé.
    const kind = await me.client.from("transactions").update({ kind: "income" }).eq("id", tx!.id);
    expect(kind.error?.message).toContain("daret_kind_mismatch");
    // Tour clôturé : plus de modification du montant ni de nouveau versement.
    expect(await setRoundClosed(me.client, me.id, r1!.id, true, DICTS.fr)).toEqual({ notice: DICTS.fr.carnet.roundClosedNotice });
    const closed = await me.client.from("transactions").update({ amount: 55 }).eq("id", tx!.id);
    expect(closed.error?.message).toContain("daret_closed");
    const pay = await recordDaretPayment(me.client, me.id, "contribution", { round_id: r1!.id, amount: "5", account_id: myAccountId }, DICTS.fr, today);
    expect(pay.error).toBe(DICTS.fr.errors.daretClosed);
    await setRoundClosed(me.client, me.id, r1!.id, false, DICTS.fr);
    // Suppression depuis l'historique : le tour retombe à 40 (le paiement noté sans compte reste).
    await me.client.from("transactions").delete().eq("id", tx!.id);
    expect(await paid()).toBe(40);
    const { data: d } = await me.client.from("darets").select("last_paid_month").eq("id", daret!.id).single();
    expect(d!.last_paid_month).toBeNull();
  });

  it("daret : maman ne voit pas mes tours et ne peut ni y payer ni y relier une opération", async () => {
    const { data: daret } = await me.client.from("darets").select("id").eq("name", "Voisines F").single();
    const { data: r1 } = await me.client
      .from("daret_rounds").select("id").eq("daret_id", daret!.id).eq("round_no", 1).single();
    const { data: seen } = await mom.client.from("daret_rounds").select("id").eq("id", r1!.id);
    expect(seen).toEqual([]);
    const pay = await recordDaretPayment(mom.client, mom.id, "contribution", { round_id: r1!.id, amount: "10" }, DICTS.fr);
    expect(pay).toEqual({ error: DICTS.fr.errors.daretRoundNotFound });
    const { data: momAccount } = await mom.client
      .from("accounts").insert({ user_id: mom.id, name: "Compte F" }).select("id").single();
    const link = await mom.client.from("transactions").insert({
      user_id: mom.id, account_id: momAccount!.id, kind: "expense", amount: 10, daret_contribution_round_id: r1!.id,
    });
    expect(link.error?.code).toBe("23503");
    const tamper = await mom.client.from("daret_rounds").update({ contribution_paid: 0 }).eq("id", r1!.id).select();
    expect(tamper.data).toEqual([]);
  });

  // -------------------------------------------------------------------------
  // Lot G : messages bancaires et transferts liés, via les mêmes fonctions que
  // les Server Actions et la route d'ingestion (client « anon » + jeton).
  // -------------------------------------------------------------------------
  it("messages bancaires : jeton, réception, validation, retrait GAB en transfert lié", async () => {
    const fr = DICTS.fr;
    const { data: cash } = await me.client
      .from("accounts").insert({ user_id: me.id, name: "Espèces G", type: "cash", currency: "EUR" }).select("id").single();
    const { data: bank } = await me.client
      .from("accounts").insert({ user_id: me.id, name: "Banque G", type: "checking", currency: "EUR" }).select("id").single();

    // Désactivé par défaut : la route répond 403 même avec un jeton valide.
    const issued = await issueBankToken(me.client, me.id, fr);
    expect(issued.token).toMatch(/^kn_/);
    const anon = createClient(url!, anonKey!, opts);
    const post = (text: string, token = issued.token!) =>
      handleIngest(new Request("http://x/api", { method: "POST", body: text, headers: { authorization: `Bearer ${token}` } }), anon);
    expect((await post("CIH: paiement de 42 EUR chez TAXI")).status).toBe(403);

    expect(await saveBankSettings(me.client, me.id, {
      enabled: "on", mode: "manual", default_bank_account_id: bank!.id, cash_account_id: cash!.id,
    }, fr)).toEqual({ notice: fr.bank.savedOn });

    // Réception : en attente, renvoi identique ignoré, OTP jamais enregistré.
    expect(await post("CIH: paiement de 42 EUR chez TAXI")).toEqual({ status: 200, body: { status: "pending" } });
    expect(await post("CIH: paiement de 42 EUR chez TAXI")).toEqual({ status: 200, body: { status: "duplicate" } });
    expect((await post("CIH: votre code OTP est 123456 pour 42 EUR")).status).toBe(202);
    expect((await post("CIH: paiement de 42 EUR chez TAXI", "kn_" + "z".repeat(43))).status).toBe(401);
    const { data: pending } = await me.client
      .from("bank_notifications").select("id, amount, merchant_or_ref, status").eq("status", "pending");
    expect(pending).toHaveLength(1);
    expect(pending![0]).toMatchObject({ amount: 42, merchant_or_ref: "TAXI" });

    // Validation depuis l'accueil : opération « bank_sms » créée.
    expect(await applyBankNotification(me.client, pending![0].id, fr)).toEqual({ notice: fr.bank.applied });
    const { data: smsTx } = await me.client.from("transactions").select("kind, amount, source").eq("account_id", bank!.id);
    expect(smsTx).toEqual([{ kind: "expense", amount: 42, source: "bank_sms" }]);

    // Totaux du mois avant le retrait (comparés après).
    const flowsOf = async () =>
      (await me.client.from("monthly_flows").select("month, currency, income, expense").order("month")).data;
    const flowsBefore = await flowsOf();

    // Retrait GAB en mode automatique : transfert lié banque → espèces.
    await saveBankSettings(me.client, me.id, { enabled: "on", mode: "auto", default_bank_account_id: bank!.id, cash_account_id: cash!.id }, fr);
    expect(await post("Attijariwafa: Retrait GAB de 300 EUR le 21/11/2026 18:00")).toEqual({ status: 200, body: { status: "applied" } });
    const { data: legs } = await me.client
      .from("transactions").select("id, account_id, kind, amount, transfer_id").not("transfer_id", "is", null)
      .in("account_id", [bank!.id, cash!.id]).order("kind");
    expect(legs!.map((l) => [l.account_id, l.kind, l.amount])).toEqual([[bank!.id, "expense", 300], [cash!.id, "income", 300]]);
    expect(legs![0].transfer_id).toBe(legs![1].transfer_id);

    // Totaux du mois : inchangés par le transfert (ni dépense ni revenu en plus).
    expect(await flowsOf()).toEqual(flowsBefore);

    // Lot B : modifier la jambe sortante répercute sur l'entrée ; le sens est figé.
    await me.client.from("transactions").update({ amount: 320, description: "GAB Maârif" }).eq("id", legs![0].id);
    const { data: sister } = await me.client.from("transactions").select("amount, description").eq("id", legs![1].id).single();
    expect(sister).toEqual({ amount: 320, description: "GAB Maârif" });
    const locked = await me.client.from("transactions").update({ kind: "income" }).eq("id", legs![0].id);
    expect(locked.error?.message).toContain("transfer_leg_locked");

    // Collage manuel d'un SMS : OTP refusé, doublon reconnu à ± 48 h.
    expect((await submitPastedSms(me.client, me.id, "رمز التحقق 556677", fr)).error).toBe(fr.errors.smsOtp);
    // Retrait déjà saisi à la main (sans SMS) la veille : le SMS collé ne le recrée pas.
    const manual = await me.client.rpc("create_linked_transfer", {
      p_from_account: bank!.id, p_to_account: cash!.id, p_amount: 150, p_occurred_on: "2026-11-23", p_description: "Retrait",
    });
    expect(manual.error).toBeNull();
    expect(await submitPastedSms(me.client, me.id, "CIH: Retrait GAB de 150 EUR le 24/11/2026 09:00", fr))
      .toEqual({ notice: fr.bank.duplicateIgnored });
    // Un second retrait réel du même montant (déjà rapproché d'un autre SMS) est bien enregistré.
    expect(await submitPastedSms(me.client, me.id, "CIH: Retrait GAB de 320 EUR le 22/11/2026 09:00", fr))
      .toEqual({ notice: fr.bank.applied });

    // Supprimer une jambe supprime le transfert entier.
    await me.client.from("transactions").delete().eq("id", legs![1].id);
    const { count } = await me.client
      .from("transactions").select("*", { count: "exact", head: true }).eq("transfer_id", legs![0].transfer_id!);
    expect(count).toBe(0);

    // Jeton révoqué : plus rien n'arrive.
    await revokeBankToken(me.client, me.id, fr);
    expect((await post("CIH: paiement de 5 EUR chez KIOSQUE")).status).toBe(401);
  });

  it("messages bancaires : maman ne voit ni ne valide mes notifications, ni n'utilise mes comptes", async () => {
    const { data: mine } = await me.client.from("bank_notifications").select("id").limit(1).single();
    const { data: seen } = await mom.client.from("bank_notifications").select("id");
    expect(seen).toEqual([]);
    const { data: settings } = await mom.client.from("bank_sync_settings").select("user_id");
    expect(settings).toEqual([]);
    const applied = await mom.client.rpc("apply_bank_notification", { p_notification_id: mine!.id });
    expect(applied.error?.message).toMatch(/bank_sync_disabled|bank_notification_not_found/);
    const { data: accs } = await me.client.from("accounts").select("id").in("name", ["Banque G", "Espèces G"]);
    const transfer = await mom.client.rpc("create_linked_transfer", {
      p_from_account: accs![0].id, p_to_account: accs![1].id, p_amount: 10,
    });
    expect(transfer.error?.message).toContain("transfer_account_not_found");
  });

  // -------------------------------------------------------------------------
  // Limitation de débit de la route d'ingestion (garde réelle en base)
  // -------------------------------------------------------------------------
  it("route sous charge : 30 requêtes / min acceptées, puis 429 + Retry-After (fr / ar), notifications intactes", async () => {
    const fr = DICTS.fr;
    const { data: momAcc } = await mom.client.from("accounts").select("id").limit(1).single();
    await saveBankSettings(mom.client, mom.id, { enabled: "on", mode: "manual", default_bank_account_id: momAcc!.id }, fr);
    const { token } = await issueBankToken(mom.client, mom.id, fr);
    const anon = createClient(url!, anonKey!, opts);
    const ip = `198.51.100.${20 + Math.floor(Math.random() * 200)}`;
    const send = (lang = "fr") =>
      handleIngest(
        new Request("http://x/api", {
          method: "POST",
          body: "Bonjour, votre nouvelle carte est disponible.",
          headers: { authorization: `Bearer ${token}`, "x-forwarded-for": ip, "accept-language": lang },
        }),
        anon,
      );
    const count = async () =>
      (await mom.client.from("bank_notifications").select("*", { count: "exact", head: true })).count;
    const before = await count();

    const statuses: number[] = [];
    for (let i = 0; i < 30; i++) statuses.push((await send()).status);
    expect(statuses.every((s) => s === 422)).toBe(true); // acceptées (message illisible, rien d'enregistré)

    const limited = await send();
    expect(limited.status).toBe(429);
    const retryAfter = Number(limited.headers?.["Retry-After"]);
    expect(retryAfter).toBeGreaterThanOrEqual(1);
    expect(retryAfter).toBeLessThanOrEqual(60);
    expect(limited.body).toEqual({ status: "rate_limited", error: fmt(fr.errors.rateLimited, { seconds: retryAfter }), retry_after: retryAfter });
    const limitedAr = await send("ar");
    expect(limitedAr.status).toBe(429);
    expect(limitedAr.body.error).toContain("طلبات كثيرة جداً");
    expect(await count()).toBe(before);
  });

  it("mauvais jetons : 10 essais par IP puis 429 ; un bon jeton depuis la même IP n'est pas bloqué", async () => {
    const anon = createClient(url!, anonKey!, opts);
    const ip = `192.0.2.${20 + Math.floor(Math.random() * 200)}`;
    const send = (token: string) =>
      handleIngest(
        new Request("http://x/api", {
          method: "POST",
          body: "CIH: paiement de 10 EUR chez KIOSQUE",
          headers: { authorization: `Bearer ${token}`, "x-forwarded-for": ip },
        }),
        anon,
      );
    for (let i = 0; i < 10; i++) expect((await send(`kn_${randomBytes(32).toString("base64url")}`)).status).toBe(401);
    const blocked = await send(`kn_${randomBytes(32).toString("base64url")}`);
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers?.["Retry-After"])).toBeLessThanOrEqual(900);

    const { token } = await issueBankToken(me.client, me.id, DICTS.fr);
    expect((await send(token!)).status).not.toBe(429);
    await revokeBankToken(me.client, me.id, DICTS.fr);
  });

  // -------------------------------------------------------------------------
  // Lot H : épargne par objectifs, cagnotte → objectif, rattrapage daret
  // -------------------------------------------------------------------------
  it("épargne : transfert lié vers le compte support, simple mise de côté, retrait, modification depuis l'historique", async () => {
    const fr = DICTS.fr;
    const today = localDate();
    const { data: bank } = await me.client
      .from("accounts").insert({ user_id: me.id, name: "Banque H", currency: "EUR" }).select("id").single();
    const { data: savings } = await me.client
      .from("accounts").insert({ user_id: me.id, name: "Épargne H", type: "savings", currency: "EUR" }).select("id").single();
    const { data: goal } = await me.client
      .from("goals").insert({ user_id: me.id, name: "Mouton", kind: "aid_adha", target_amount: 1000, account_id: savings!.id, auto_save_pct: 10 })
      .select("id").single();
    const saved = async () => Number((await me.client.from("goals").select("saved_amount").eq("id", goal!.id).single()).data!.saved_amount);
    const flows = async () => (await me.client.from("monthly_flows").select("month, currency, income, expense").order("month")).data;
    const flowsBefore = await flows();

    // Depuis un autre compte : transfert lié, la jambe d'arrivée porte le lien.
    expect(await moveGoalMoney(me.client, me.id, "in", { goal_id: goal!.id, amount: "٣٠٠", account_id: bank!.id }, fr, today))
      .toEqual({ notice: fr.goals.added });
    expect(await saved()).toBe(300);
    const { data: legs } = await me.client
      .from("transactions").select("id, account_id, kind, savings_goal_id, transfer_id").eq("savings_goal_id", goal!.id);
    expect(legs).toHaveLength(1);
    expect(legs![0]).toMatchObject({ account_id: savings!.id, kind: "income" });
    expect(await flows()).toEqual(flowsBefore); // un transfert n'est ni revenu ni dépense

    // Sans mouvement : simple mise de côté, aucune opération créée.
    await moveGoalMoney(me.client, me.id, "in", { goal_id: goal!.id, amount: "100" }, fr, today);
    expect(await saved()).toBe(400);

    // Retrait vers la banque (transfert lié) ; au-delà du mis de côté : refusé sous le champ.
    expect(await moveGoalMoney(me.client, me.id, "out", { goal_id: goal!.id, amount: "50", account_id: bank!.id }, fr, today))
      .toEqual({ notice: fr.goals.withdrawn });
    expect(await saved()).toBe(350);
    expect(await moveGoalMoney(me.client, me.id, "out", { goal_id: goal!.id, amount: "9999" }, fr, today))
      .toEqual({ error: fr.errors.goalInsufficient, field: "amount" });
    expect(await moveGoalMoney(me.client, me.id, "in", { goal_id: goal!.id, amount: "700" }, fr, today))
      .toEqual({ error: fr.errors.goalSavedAboveTarget, field: "amount" });

    // Lot B : modifier le versement (300 → 250) ; la jumelle et l'objectif suivent.
    await me.client.from("transactions").update({ amount: 250 }).eq("id", legs![0].id);
    expect(await saved()).toBe(300);
    const { data: twin } = await me.client
      .from("transactions").select("amount").eq("transfer_id", legs![0].transfer_id!).eq("kind", "expense").single();
    expect(twin!.amount).toBe(250);

    // Objectif archivé : plus rien ne s'y relie.
    await me.client.from("goals").update({ closed_at: new Date().toISOString() }).eq("id", goal!.id);
    expect((await moveGoalMoney(me.client, me.id, "in", { goal_id: goal!.id, amount: "10", account_id: bank!.id }, fr, today)).error)
      .toBe(fr.errors.goalClosed);
    await me.client.from("goals").update({ closed_at: null }).eq("id", goal!.id);
  });

  it("daret : cagnotte fléchée vers un objectif, et cotisation en retard payée sur son tour", async () => {
    const fr = DICTS.fr;
    const today = localDate();
    const { data: bank } = await me.client.from("accounts").select("id").eq("name", "Banque H").single();
    const { data: goal } = await me.client.from("goals").select("id, saved_amount").eq("name", "Mouton").single();
    const before = Number(goal!.saved_amount);

    // Mon tour = ce mois-ci : la cagnotte encaissée alimente l'objectif.
    const { data: d1 } = await me.client
      .from("darets").insert({ user_id: me.id, name: "Daret H", contribution: 100, members: 2, my_turn: 1, start_month: `${today.slice(0, 7)}-01` })
      .select("id").single();
    const { data: r1 } = await me.client.from("daret_rounds").select("id").eq("daret_id", d1!.id).eq("round_no", 1).single();
    expect(await recordDaretPayment(me.client, me.id, "pot", { round_id: r1!.id, amount: "200", account_id: bank!.id, goal_id: goal!.id }, fr, today))
      .toEqual({ notice: fr.carnet.received });
    const { data: g } = await me.client.from("goals").select("saved_amount").eq("id", goal!.id).single();
    expect(Number(g!.saved_amount)).toBe(before + 200);
    const { data: potTx } = await me.client
      .from("transactions").select("kind, savings_goal_id").eq("daret_pot_round_id", r1!.id).single();
    expect(potTx).toEqual({ kind: "income", savings_goal_id: goal!.id });

    // Daret commencée il y a 2 mois : le tour 1 (en retard) se paie sur son tour précis.
    const [y, m] = today.slice(0, 7).split("-").map(Number);
    const start = new Date(Date.UTC(y, m - 3, 1)).toISOString().slice(0, 10);
    const { data: d2 } = await me.client
      .from("darets").insert({ user_id: me.id, name: "Daret retard", contribution: 150, members: 4, my_turn: 4, start_month: start })
      .select("id").single();
    const { data: late } = await me.client.from("daret_rounds").select("id, month").eq("daret_id", d2!.id).eq("round_no", 1).single();
    expect(await recordDaretPayment(me.client, me.id, "contribution", { round_id: late!.id, amount: "150", account_id: bank!.id }, fr, today))
      .toEqual({ notice: fr.carnet.paidThisMonth });
    const { data: paid } = await me.client
      .from("daret_rounds").select("round_no, contribution_status").eq("daret_id", d2!.id).order("round_no");
    expect(paid!.map((r) => r.contribution_status)).toEqual(["paid", "pending", "pending", "pending"]);
    const { data: lateTx } = await me.client
      .from("transactions").select("daret_contribution_round_id").eq("daret_contribution_round_id", late!.id).single();
    expect(lateTx!.daret_contribution_round_id).toBe(late!.id);
  });

  // -------------------------------------------------------------------------
  // Lot I : prêts empruntés / accordés, remboursements partiels
  // -------------------------------------------------------------------------
  it("prêts : remboursements partiels, soldé puis de nouveau en cours, hors des totaux du mois", async () => {
    const { data: bank } = await me.client.from("accounts").select("id").eq("name", "Banque H").single();
    const { data: loanRow, error } = await me.client
      .from("debts")
      .insert({ user_id: me.id, person: "Oncle Driss", direction: "i_owe", amount: 600, monthly_installment: 200, due_day: 5, account_id: bank!.id })
      .select("id, status, remaining_amount").single();
    expect(error).toBeNull();
    expect(loanRow).toMatchObject({ status: "active", remaining_amount: 600 });
    const state = async () =>
      (await me.client.from("debts").select("paid, remaining_amount, status").eq("id", loanRow!.id).single()).data;
    const flows = async () => (await me.client.from("monthly_flows").select("month, currency, income, expense").order("month")).data;
    const before = await flows();

    const { data: r1 } = await me.client
      .from("transactions").insert({ user_id: me.id, account_id: bank!.id, kind: "expense", amount: 200, debt_id: loanRow!.id })
      .select("id").single();
    expect(await state()).toEqual({ paid: 200, remaining_amount: 400, status: "active" });
    await me.client.from("transactions").insert({ user_id: me.id, account_id: bank!.id, kind: "expense", amount: 400, debt_id: loanRow!.id });
    expect(await state()).toEqual({ paid: 600, remaining_amount: 0, status: "paid_off" });
    expect(await flows()).toEqual(before); // remboursements : ni dépense ni revenu de consommation

    // Historique (lot B) : supprimer un remboursement fait repasser en cours.
    await me.client.from("transactions").delete().eq("id", r1!.id);
    expect(await state()).toEqual({ paid: 400, remaining_amount: 200, status: "active" });

    // Le reste dû n'est jamais saisi à la main ; maman ne voit pas ce prêt.
    const forged = await me.client.from("debts").update({ remaining_amount: 0 }).eq("id", loanRow!.id);
    expect(forged.error).not.toBeNull();
    const { data: seen } = await mom.client.from("debts").select("id").eq("id", loanRow!.id);
    expect(seen).toEqual([]);
  });

  it("prêts : versement hors compte traçable puis annulé (soldé → en cours), sans toucher aux comptes", async () => {
    const fr = DICTS.fr;
    const { data: loanRow } = await me.client
      .from("debts").insert({ user_id: me.id, person: "Tante Fatima", direction: "owed_to_me", amount: 300 })
      .select("id").single();
    const state = async () =>
      (await me.client.from("debts").select("paid, remaining_amount, status").eq("id", loanRow!.id).single()).data;
    const { count: txBefore } = await me.client.from("transactions").select("*", { count: "exact", head: true });
    const flowsBefore = (await me.client.from("monthly_flows").select("month, currency, income, expense").order("month")).data;

    expect(await recordOffAccountRepayment(me.client, me.id, { debt_id: loanRow!.id, amount: 300 }, fr)).toEqual({ notice: fr.carnet.saved });
    expect(await state()).toEqual({ paid: 300, remaining_amount: 0, status: "paid_off" });
    expect(await recordOffAccountRepayment(me.client, me.id, { debt_id: loanRow!.id, amount: 1 }, fr))
      .toEqual({ error: fr.errors.debtOverpaid, field: "amount" });
    const { data: rows } = await me.client
      .from("debt_offaccount_repayments").select("id, amount").eq("debt_id", loanRow!.id);
    expect(rows).toHaveLength(1);

    // Maman ne voit ni n'annule ce versement.
    expect(await removeOffAccountRepayment(mom.client, mom.id, rows![0].id, fr)).toEqual({ error: fr.errors.offAccountNotFound });
    expect(await state()).toEqual({ paid: 300, remaining_amount: 0, status: "paid_off" });

    // Annulation : le prêt soldé repasse en cours, rien d'autre ne bouge.
    expect(await removeOffAccountRepayment(me.client, me.id, rows![0].id, fr)).toEqual({ notice: fr.carnet.repaymentCancelled });
    expect(await state()).toEqual({ paid: 0, remaining_amount: 300, status: "active" });
    expect(await removeOffAccountRepayment(me.client, me.id, rows![0].id, fr)).toEqual({ error: fr.errors.offAccountNotFound });
    const { count: txAfter } = await me.client.from("transactions").select("*", { count: "exact", head: true });
    expect(txAfter).toBe(txBefore);
    expect((await me.client.from("monthly_flows").select("month, currency, income, expense").order("month")).data).toEqual(flowsBefore);

    // Le remboursé ne s'écrit jamais directement.
    const direct = await me.client.from("debts").update({ paid: 100 }).eq("id", loanRow!.id);
    expect(direct.error?.message).toContain("debt_paid_managed");
  });

  it("supprimer le compte de maman n'affecte pas mes données", async () => {
    const { count: before } = await me.client
      .from("transactions").select("*", { count: "exact", head: true });
    expect(before).toBeGreaterThan(0);
    const { error } = await admin.auth.admin.deleteUser(mom.id);
    expect(error).toBeNull();
    const { count } = await me.client
      .from("transactions").select("*", { count: "exact", head: true });
    expect(count).toBe(before);
    const { count: momLeft } = await admin
      .from("transactions").select("*", { count: "exact", head: true }).eq("user_id", mom.id);
    expect(momLeft).toBe(0);
    mom = undefined as never;
  });
});
