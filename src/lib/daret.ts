// Daret (lot F) : versements, cagnotte, clôture et conditions, sur la table
// daret_rounds. La base fait foi : plafonds, sens (dépense / revenu), tour de
// réception, tours et daret clôturés, resynchronisation de last_paid_month et
// received. Ce module ne fait que traduire chaque demande en une écriture et
// chaque refus en un message clair (fr / ar) rattaché au bon champ.
//
// Il reçoit le client Supabase soumis à la RLS : il ne voit et n'écrit que les
// lignes de la personne connectée. Partagé par les Server Actions et les tests.
import type { SupabaseClient } from "@supabase/supabase-js";
import { daretErrorMessage, transactionErrorField, transactionErrorMessage } from "./db-errors";
import { invalid } from "./form-errors";
import { localDate } from "./format";
import { fmt, type Dict } from "./i18n/dict";
import { moveGoalMoney } from "./savings";
import { daretEditSchema, daretPaySchema } from "./schemas";

export type DaretResult = { error?: string; notice?: string; field?: string };

export type DaretRound = {
  id: string;
  daret_id: string;
  round_no: number;
  month: string;
  contribution_due: number | string;
  contribution_paid: number | string;
  contribution_status: "pending" | "partial" | "paid";
  pot_due: number | string;
  pot_received: number | string;
  pot_status: "none" | "pending" | "partial" | "received";
  closed_at: string | null;
};

export const ROUND_COLUMNS =
  "id, daret_id, round_no, month, contribution_due, contribution_paid, contribution_status, pot_due, pot_received, pot_status, closed_at";

export const contributionLeft = (r: DaretRound) => Math.max(0, Number(r.contribution_due) - Number(r.contribution_paid));
export const potLeft = (r: DaretRound) => Math.max(0, Number(r.pot_due) - Number(r.pot_received));

/** Tour du mois donné (AAAA-MM-JJ), s'il existe. */
export function roundForMonth(rounds: DaretRound[], today: string) {
  const month = `${today.slice(0, 7)}-01`;
  return rounds.find((r) => r.month === month);
}

/** Catégorie par défaut retrouvée par sa CLÉ (fiable même si elle a été renommée). */
async function categoryByKey(supabase: SupabaseClient, userId: string, key: string, kind: "income" | "expense") {
  const { data } = await supabase
    .from("categories")
    .select("id")
    .eq("user_id", userId)
    .eq("key", key)
    .eq("kind", kind)
    .maybeSingle();
  return (data?.id as string | undefined) ?? null;
}

async function loadRound(supabase: SupabaseClient, userId: string, roundId: string) {
  const { data } = await supabase
    .from("daret_rounds")
    .select(`${ROUND_COLUMNS}, darets(name)`)
    .eq("id", roundId)
    .eq("user_id", userId)
    .maybeSingle();
  return data as (DaretRound & { darets: { name: string } | null }) | null;
}

/**
 * Cotisation (role = "contribution") ou cagnotte (role = "pot") versée sur un
 * tour, totale ou partielle.
 * - Avec un compte : une opération reliée au tour (dépense ou revenu) ; la base
 *   met à jour le tour, puis la daret.
 * - Sans compte : le montant est noté directement sur le tour (espèces…).
 */
export async function recordDaretPayment(
  supabase: SupabaseClient,
  userId: string,
  role: "contribution" | "pot",
  input: { round_id: unknown; amount: unknown; account_id?: unknown; goal_id?: unknown },
  t: Dict,
  today = localDate(),
): Promise<DaretResult> {
  const e = t.errors;
  const parsed = daretPaySchema(e).safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const { round_id, amount, account_id } = parsed.data;
  // Fléchage vers un objectif : cagnotte uniquement (lot H).
  const goal_id = role === "pot" ? parsed.data.goal_id : undefined;
  if (goal_id) {
    const { data: goal } = await supabase
      .from("goals")
      .select("target_amount, saved_amount, closed_at")
      .eq("id", goal_id)
      .eq("user_id", userId)
      .maybeSingle();
    if (!goal) return { error: e.goalNotFound, field: "goal_id" };
    if (goal.closed_at) return { error: e.goalClosed, field: "goal_id" };
    if (Number(goal.saved_amount) + amount > Number(goal.target_amount) + 0.001) {
      return { error: e.goalSavedAboveTarget, field: "goal_id" };
    }
  }

  const round = await loadRound(supabase, userId, round_id);
  if (!round) return { error: e.daretRoundNotFound };
  const name = round.darets?.name ?? "";

  if (account_id) {
    const kind = role === "pot" ? "income" : "expense";
    const category_id = await categoryByKey(
      supabase,
      userId,
      role === "pot" ? "daret_received" : "daret_contribution",
      kind,
    );
    const { error } = await supabase.from("transactions").insert({
      user_id: userId,
      account_id,
      kind,
      amount,
      category_id,
      occurred_on: today,
      description: fmt(role === "pot" ? t.carnet.txPot : t.carnet.txContribution, { name }).slice(0, 200),
      ...(role === "pot" ? { daret_pot_round_id: round.id } : { daret_contribution_round_id: round.id }),
      // La cagnotte reliée alimente aussi l'objectif (la base tient le mis de côté).
      ...(goal_id ? { savings_goal_id: goal_id } : {}),
    });
    if (error) return { error: transactionErrorMessage(error, e), field: transactionErrorField(error, e) };
  } else {
    // Sans opération : mêmes règles, appliquées par la base (plafond, clôture).
    if (role === "pot" && Number(round.pot_due) === 0) return { error: e.daretPotNotMyTurn, field: "amount" };
    const column = role === "pot" ? "pot_received" : "contribution_paid";
    const current = Number(role === "pot" ? round.pot_received : round.contribution_paid);
    const { data, error } = await supabase
      .from("daret_rounds")
      .update({ [column]: Math.round((current + amount) * 100) / 100 })
      .eq("id", round.id)
      .eq("user_id", userId)
      .select("id");
    if (error) return daretErrorMessage(error, e);
    if (!data?.length) return { error: e.daretRoundNotFound };
    // Sans compte : la cagnotte est simplement mise de côté sur l'objectif.
    if (goal_id) {
      const moved = await moveGoalMoney(supabase, userId, "in", { goal_id, amount }, t, today);
      if (moved.error) return { ...moved, field: "goal_id" };
    }
  }

  const fullyDone =
    role === "pot" ? amount >= potLeft(round) : amount >= contributionLeft(round);
  return { notice: fullyDone ? (role === "pot" ? t.carnet.received : t.carnet.paidThisMonth) : t.carnet.paymentSaved };
}

/** Clôturer ou rouvrir un tour. */
export async function setRoundClosed(
  supabase: SupabaseClient,
  userId: string,
  roundId: unknown,
  closed: boolean,
  t: Dict,
): Promise<DaretResult> {
  if (typeof roundId !== "string" || !/^[0-9a-f-]{36}$/i.test(roundId)) return { error: t.errors.daretRoundNotFound };
  const { data, error } = await supabase
    .from("daret_rounds")
    .update({ closed_at: closed ? new Date().toISOString() : null })
    .eq("id", roundId)
    .eq("user_id", userId)
    .select("id");
  if (error) return daretErrorMessage(error, t.errors);
  if (!data?.length) return { error: t.errors.daretRoundNotFound };
  return { notice: closed ? t.carnet.roundClosedNotice : t.carnet.roundReopened };
}

/** Clôturer ou rouvrir une daret entière. */
export async function setDaretClosed(
  supabase: SupabaseClient,
  userId: string,
  daretId: unknown,
  closed: boolean,
  t: Dict,
): Promise<DaretResult> {
  if (typeof daretId !== "string" || !/^[0-9a-f-]{36}$/i.test(daretId)) return { error: t.carnet.notFound };
  const { data, error } = await supabase
    .from("darets")
    .update({ closed_at: closed ? new Date().toISOString() : null })
    .eq("id", daretId)
    .eq("user_id", userId)
    .select("id");
  if (error) return daretErrorMessage(error, t.errors);
  if (!data?.length) return { error: t.carnet.notFound };
  return { notice: closed ? t.carnet.daretClosedNotice : t.carnet.daretReopened };
}

/**
 * Modifier une daret. Le nom l'est toujours ; cotisation, membres, tour et
 * premier mois seulement s'ils sont envoyés (champs désactivés = verrouillés)
 * et tant que rien n'a été payé ni reçu (sinon la base refuse :
 * daret_terms_locked).
 */
export async function updateDaret(
  supabase: SupabaseClient,
  userId: string,
  input: Record<string, unknown>,
  t: Dict,
): Promise<DaretResult> {
  const parsed = daretEditSchema(t.errors, t.carnet).safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const { id, name, contribution, members, my_turn, start_month } = parsed.data;
  const values: Record<string, unknown> = { name };
  if (contribution !== undefined) values.contribution = contribution;
  if (members !== undefined) values.members = members;
  if (my_turn !== undefined) values.my_turn = my_turn;
  if (start_month !== undefined) values.start_month = `${start_month}-01`;

  const { data, error } = await supabase.from("darets").update(values).eq("id", id).eq("user_id", userId).select("id");
  if (error) {
    // Tour au-delà du nombre de membres (contrainte de la table).
    if (error.message.includes("darets_check")) return { error: t.carnet.turnTooHigh, field: "my_turn" };
    return daretErrorMessage(error, t.errors);
  }
  if (!data?.length) return { error: t.carnet.notFound };
  return { notice: t.carnet.daretUpdated };
}

/** Supprimer une daret : refusé par la base si des opérations y sont reliées. */
export async function removeDaret(
  supabase: SupabaseClient,
  userId: string,
  daretId: unknown,
  t: Dict,
): Promise<DaretResult> {
  if (typeof daretId !== "string" || !/^[0-9a-f-]{36}$/i.test(daretId)) return { error: t.carnet.notFound };
  const { error } = await supabase.from("darets").delete().eq("id", daretId).eq("user_id", userId);
  if (error) return daretErrorMessage(error, t.errors);
  return {};
}
