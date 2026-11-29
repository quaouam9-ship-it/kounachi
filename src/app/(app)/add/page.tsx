import Link from "next/link";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { localDate } from "@/lib/format";
import { categoryName } from "@/lib/i18n/dict";
import { getDict } from "@/lib/i18n/server";
import { PasteSms } from "./paste-sms";
import { QuickAddForm, type Editing } from "./quick-add-form";

export default async function AddPage({
  searchParams,
}: {
  searchParams: Promise<{ offline?: string; edit?: string }>;
}) {
  const { supabase, user } = await requireUser();
  const t = await getDict();
  const { offline, edit } = await searchParams;
  const since = localDate(-90);

  // Mode modification : la transaction doit appartenir à la personne connectée
  // (RLS + filtre user_id) ; sinon, « introuvable ».
  let editing: Editing | undefined;
  if (edit !== undefined) {
    const id = z.uuid().safeParse(edit);
    const { data: tx } = id.success
      ? await supabase
          .from("transactions")
          .select(
            `id, kind, amount, occurred_on, description, category_id, account_id, transfer_id, debts(person),
             contribution:daret_rounds!transactions_daret_contribution_fk(round_no, darets(name)),
             pot:daret_rounds!transactions_daret_pot_fk(round_no, darets(name))`,
          )
          .eq("id", id.data)
          .eq("user_id", user.id)
          .maybeSingle()
      : { data: null };
    if (!tx) {
      return (
        <section className="card empty">
          <p>{t.errors.transactionNotFound}</p>
          <Link href="/dashboard" className="btn">{t.nav.dashboard}</Link>
        </section>
      );
    }
    editing = {
      id: tx.id,
      kind: tx.kind as "income" | "expense",
      amount: Number(tx.amount).toFixed(2).replace(".", ","),
      date: tx.occurred_on,
      description: tx.description,
      category_id: tx.category_id,
      account_id: tx.account_id,
      // Remboursement relié à une dette : le reste dû suit automatiquement (base de données).
      debtPerson: (tx.debts as unknown as { person: string } | null)?.person ?? null,
      // Cotisation ou cagnotte de daret reliée (lot F) : le tour suit automatiquement.
      daretLink: daretLinkOf(tx),
      // Jambe d'un virement interne (lot G) : la jumelle suit automatiquement.
      transfer: !!tx.transfer_id,
    };
  }

  const [{ data: accounts }, { data: categories }, { data: recent }] = await Promise.all([
    supabase.from("accounts").select("id, name, currency, archived").eq("user_id", user.id).order("created_at"),
    supabase.from("categories").select("id, name, kind, key, hidden").eq("user_id", user.id),
    supabase
      .from("transactions")
      .select("account_id, category_id")
      .eq("user_id", user.id)
      .gte("occurred_on", since)
      .order("created_at", { ascending: false })
      .limit(500),
  ]);

  // Comptes archivés et catégories masquées ne sont plus proposés… sauf celui ou
  // celle de l'opération modifiée, pour pouvoir le garder.
  const usableAccounts = (accounts ?? [])
    .filter((a) => !a.archived || a.id === editing?.account_id)
    .map((a) => ({ id: a.id, name: a.archived ? `${a.name} ${t.quickAdd.archivedTag}` : a.name, currency: a.currency }));

  if (!usableAccounts.length) {
    return (
      <section className="card empty">
        <p>{t.dashboard.createAccountFirst}</p>
        <Link href="/dashboard" className="btn">{t.dashboard.addAccount}</Link>
      </section>
    );
  }

  // Catégories les plus utilisées d'abord : moins de choix à faire à chaque saisie.
  const usage = new Map<string, number>();
  for (const r of recent ?? []) if (r.category_id) usage.set(r.category_id, (usage.get(r.category_id) ?? 0) + 1);
  const sorted = (categories ?? [])
    .filter((c) => !c.hidden || c.id === editing?.category_id)
    .map((c) => {
      const label = categoryName(t, c.name, c.key);
      return {
        id: c.id,
        kind: c.kind as "income" | "expense",
        label: c.hidden ? `${label} ${t.quickAdd.hiddenTag}` : label,
        uses: usage.get(c.id) ?? 0,
      };
    })
    .sort((a, b) => b.uses - a.uses || a.label.localeCompare(b.label));

  return (
    <QuickAddForm
      paste={<PasteSms />}
      accounts={usableAccounts}
      categories={sorted}
      defaultAccountId={recent?.[0]?.account_id ?? usableAccounts[0].id}
      today={localDate()}
      processOffline={!editing && offline === "1"}
      editing={editing}
    />
  );
}

type DaretLinkRow = { round_no: number; darets: { name: string } | null } | null;

function daretLinkOf(tx: { contribution?: unknown; pot?: unknown }) {
  const contribution = tx.contribution as DaretLinkRow;
  const pot = tx.pot as DaretLinkRow;
  const row = contribution ?? pot;
  if (!row) return null;
  return { role: pot ? ("pot" as const) : ("contribution" as const), name: row.darets?.name ?? "", round: row.round_no };
}
