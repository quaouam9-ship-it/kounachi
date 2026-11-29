// Lot H : épargne par objectifs. Reçoit le client Supabase soumis à la RLS ;
// la base fait foi (lien opération → objectif, resynchronisation exacte du
// mis de côté, jamais sous 0 ni au-dessus du visé, objectif archivé figé).
//
// Trois façons d'alimenter (ou de retirer) :
// - depuis / vers un AUTRE compte que le compte support : transfert lié
//   (create_linked_transfer), la jambe du compte support porte savings_goal_id ;
// - sans mouvement (même compte, ou pas de compte support) : simple mise de
//   côté, le montant est noté sur l'objectif (aucune fausse opération) ;
// - une cagnotte de daret encaissée peut être fléchée vers un objectif.
import type { SupabaseClient } from "@supabase/supabase-js";
import { goalErrorMessage, transactionErrorMessage } from "./db-errors";
import { invalid } from "./form-errors";
import { localDate } from "./format";
import { fmt, type Dict } from "./i18n/dict";
import { monthlyNeeded } from "./planning";
import { goalMoveSchema } from "./schemas";

export type GoalStatus = "active" | "completed" | "archived";

export type SavingsGoal = {
  id: string;
  name: string;
  kind: string;
  target_amount: number | string;
  saved_amount: number | string;
  target_date: string | null;
  closed_at: string | null;
  auto_save_pct: number | null;
  account_id: string | null;
  status: GoalStatus;
};

export type SavingsResult = { error?: string; notice?: string; field?: string };

/** Pourcentage atteint, borné à 0–100. */
export function goalPercent(g: { target_amount: number | string; saved_amount: number | string }) {
  const target = Number(g.target_amount);
  if (!(target > 0)) return 0;
  return Math.max(0, Math.min(100, Math.round((Number(g.saved_amount) / target) * 100)));
}

/** Effort mensuel recommandé jusqu'à la date visée (null sans date). */
export function monthlyEffort(g: SavingsGoal, today = localDate()) {
  return g.status === "active" ? monthlyNeeded(g, today) : null;
}

/**
 * Suggestion d'épargne du mois pour un objectif à épargne automatique :
 * pourcentage des revenus du mois, moins ce qui a déjà été versé ce mois-ci,
 * sans dépasser ce qu'il manque.
 */
export function savingsSuggestion(
  g: Pick<SavingsGoal, "auto_save_pct" | "target_amount" | "saved_amount" | "status">,
  monthIncome: number,
  depositedThisMonth = 0,
) {
  if (g.status !== "active" || !g.auto_save_pct || monthIncome <= 0) return 0;
  const wanted = (monthIncome * g.auto_save_pct) / 100 - depositedThisMonth;
  const missing = Number(g.target_amount) - Number(g.saved_amount);
  return Math.max(0, Math.round(Math.min(wanted, missing) * 100) / 100);
}

async function loadGoal(supabase: SupabaseClient, userId: string, id: string) {
  const { data } = await supabase
    .from("goals")
    .select("id, name, target_amount, saved_amount, closed_at, account_id")
    .eq("id", id)
    .eq("user_id", userId)
    .maybeSingle();
  return data as { id: string; name: string; target_amount: number; saved_amount: number; closed_at: string | null; account_id: string | null } | null;
}

/**
 * Verser (direction = "in") ou retirer (direction = "out") sur un objectif.
 * `account_id` : compte d'où vient (ou où va) l'argent ; vide = sans mouvement.
 */
export async function moveGoalMoney(
  supabase: SupabaseClient,
  userId: string,
  direction: "in" | "out",
  input: { goal_id: unknown; amount: unknown; account_id?: unknown },
  t: Dict,
  today = localDate(),
): Promise<SavingsResult> {
  const e = t.errors;
  const parsed = goalMoveSchema(e).safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const { goal_id, amount, account_id } = parsed.data;

  const goal = await loadGoal(supabase, userId, goal_id);
  if (!goal) return { error: e.goalNotFound };
  if (goal.closed_at) return { error: e.goalClosed };
  const saved = Number(goal.saved_amount);
  if (direction === "in" && saved + amount > Number(goal.target_amount) + 0.001) {
    return { error: e.goalSavedAboveTarget, field: "amount" };
  }
  if (direction === "out" && amount > saved + 0.001) return { error: e.goalInsufficient, field: "amount" };

  const moves = goal.account_id && account_id && account_id !== goal.account_id;
  if (!moves) {
    // Simple mise de côté (ou reprise) : aucun argent ne bouge entre comptes.
    const next = Math.round((direction === "in" ? saved + amount : saved - amount) * 100) / 100;
    const { error } = await supabase.from("goals").update({ saved_amount: next }).eq("id", goal.id).eq("user_id", userId);
    if (error) return { error: goalErrorMessage(error, e) };
    return { notice: direction === "in" ? t.goals.added : t.goals.withdrawn };
  }

  // Transfert lié entre le compte choisi et le compte support de l'objectif.
  const [from, to] = direction === "in" ? [account_id, goal.account_id!] : [goal.account_id!, account_id];
  const { data: transferId, error: transferError } = await supabase.rpc("create_linked_transfer", {
    p_from_account: from,
    p_to_account: to,
    p_amount: amount,
    p_occurred_on: today,
    p_description: fmt(direction === "in" ? t.goals.txDeposit : t.goals.txWithdraw, { name: goal.name }).slice(0, 200),
  });
  if (transferError) return { error: transactionErrorMessage(transferError, e) };

  // La jambe du compte support porte le lien : entrée = versement, sortie = retrait.
  const { error: linkError } = await supabase
    .from("transactions")
    .update({ savings_goal_id: goal.id })
    .eq("transfer_id", transferId as string)
    .eq("user_id", userId)
    .eq("kind", direction === "in" ? "income" : "expense");
  if (linkError) {
    // Rien ne doit rester à moitié fait : le transfert est annulé (la jumelle suit).
    await supabase.from("transactions").delete().eq("transfer_id", transferId as string).eq("user_id", userId);
    return { error: transactionErrorMessage(linkError, e), field: "amount" };
  }
  return { notice: direction === "in" ? t.goals.added : t.goals.withdrawn };
}
