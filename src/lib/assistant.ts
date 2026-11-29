import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import type { SupabaseClient } from "@supabase/supabase-js";

const MODEL = "claude-opus-5-5";

// Prompt système stable (en tête, pour le cache) ; les données de l'utilisateur
// arrivent dans un second bloc.
const SYSTEM_PROMPT = `Tu es l'assistant financier personnel de l'utilisateur, dans l'application Finance AI.
Tu réponds en français, de façon claire et concise.
Tu disposes uniquement des données financières de CET utilisateur, fournies ci-dessous. Tu n'as accès à aucune autre personne.
Tu aides à comprendre les dépenses, construire un budget, suivre des objectifs d'épargne et repérer des tendances.
Tu n'es pas un conseiller financier agréé : pour les placements, les produits financiers précis ou les décisions fiscales, donne des informations générales et recommande de consulter un professionnel.
N'invente jamais de chiffres : si une donnée manque, dis-le.`;

let client: Anthropic | null = null;
function anthropic() {
  client ??= new Anthropic(); // lit ANTHROPIC_API_KEY
  return client;
}

/**
 * Résumé des finances de l'utilisateur connecté. `supabase` est le client
 * soumis à la RLS : il est impossible d'y lire les données d'un autre compte.
 */
export async function buildFinancialContext(supabase: SupabaseClient, userId: string) {
  const since = new Date();
  since.setDate(since.getDate() - 90);
  const month = new Date().toISOString().slice(0, 7) + "-01";

  const [settings, accounts, tx, budgets, goals] = await Promise.all([
    supabase.from("user_settings").select("currency").eq("user_id", userId).single(),
    supabase.from("accounts").select("id, name, type, currency, opening_balance").eq("user_id", userId),
    supabase
      .from("transactions")
      .select("account_id, kind, amount, occurred_on, description, categories(name)")
      .eq("user_id", userId)
      .gte("occurred_on", since.toISOString().slice(0, 10))
      .order("occurred_on", { ascending: false })
      .limit(500),
    supabase
      .from("budgets")
      .select("amount, month, categories(name)")
      .eq("user_id", userId)
      .eq("month", month),
    supabase.from("goals").select("name, target_amount, saved_amount, target_date").eq("user_id", userId),
  ]);

  const byCategory: Record<string, { income: number; expense: number }> = {};
  for (const t of tx.data ?? []) {
    const name = (t.categories as unknown as { name: string } | null)?.name ?? "Sans catégorie";
    byCategory[name] ??= { income: 0, expense: 0 };
    byCategory[name][t.kind as "income" | "expense"] += Number(t.amount);
  }

  return JSON.stringify(
    {
      devise_par_defaut: settings.data?.currency ?? "EUR",
      note: "Chaque compte a sa propre devise ; les montants d'une transaction sont dans la devise de son compte. Ne jamais additionner des devises différentes.",
      date_du_jour: new Date().toISOString().slice(0, 10),
      comptes: accounts.data ?? [],
      totaux_90_jours_par_categorie: byCategory,
      transactions_recentes: (tx.data ?? []).slice(0, 60),
      budgets_du_mois: budgets.data ?? [],
      objectifs: goals.data ?? [],
    },
    null,
    1,
  );
}

export async function askAssistant(
  history: { role: "user" | "assistant"; content: string }[],
  financialContext: string,
): Promise<string> {
  const response = await anthropic().beta.messages.create({
    model: MODEL,
    max_tokens: 16000,
    output_config: { effort: "low" }, // conversation : réponses rapides
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system: [
      { type: "text", text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } },
      { type: "text", text: `Données financières de l'utilisateur (JSON) :\n${financialContext}` },
    ],
    messages: history,
  });

  if (response.stop_reason === "refusal") {
    return "Je ne peux pas répondre à cette demande. Essayez de la reformuler.";
  }
  const text = response.content
    .flatMap((b) => (b.type === "text" ? [b.text] : []))
    .join("\n")
    .trim();
  if (response.stop_reason === "max_tokens") return `${text}\n\n(Réponse tronquée.)`;
  return text || "Je n'ai pas de réponse à proposer.";
}
