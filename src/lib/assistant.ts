import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import type { SupabaseClient } from "@supabase/supabase-js";
import { APP_TIMEZONE, DEFAULT_CURRENCY, localDate } from "./format";

const MODEL = "claude-opus-5-5";

// Prompt système stable (en tête, pour le cache) ; les données de l'utilisateur
// arrivent dans un second bloc.
const SYSTEM_PROMPT = `Tu es l'assistant financier personnel de l'utilisateur, dans l'application Kounachi (كناشي).
Tu disposes uniquement des données financières de CET utilisateur, fournies ci-dessous. Tu n'as accès à aucune autre personne.
Tu aides à comprendre les dépenses, construire un budget, suivre des objectifs d'épargne et repérer des tendances.

Contexte : l'utilisateur vit au Maroc. La monnaie principale est le dirham (MAD, écrit « DH »). Tiens compte de la réalité marocaine quand c'est utile :
- dépenses saisonnières : Ramadan, Aïd al-Fitr, Aïd al-Adha (achat du mouton), rentrée scolaire en septembre, vacances d'été, mariages et fêtes familiales ; aide pour les anticiper en mettant de côté chaque mois ;
- solidarité familiale : l'aide aux parents et à la famille est une dépense normale et souvent prioritaire, ne la présente jamais comme du gaspillage ;
- la daret (tontine) : chaque membre cotise un montant fixe chaque mois et reçoit à tour de rôle la cagnotte ; elle compte comme une épargne ;
- paiements courants : espèces, hanout avec crédit (« carnet »), wallets mobiles, factures d'eau et d'électricité, recharges téléphoniques ;
- la zakat : 2,5 % de l'épargne détenue pendant une année lunaire, si elle dépasse le nissab (valeur de 85 g d'or). Tu ne connais pas le cours actuel de l'or : demande-le ou invite l'utilisateur à le vérifier, et précise qu'en cas de doute il peut consulter une personne de confiance ou un savant ;
- si l'utilisateur pose la question, tu peux mentionner l'existence des banques participatives (finance islamique) au Maroc, de façon neutre.

Langue : réponds dans la langue de l'utilisateur. S'il écrit en darija (en lettres arabes ou latines, ex. « chhal sreft had chhar ? »), réponds en darija simple ; en arabe, réponds en arabe ; sinon en français. Si la langue du message est ambiguë, utilise la langue de l'interface (champ langue_interface). Reste clair, chaleureux et concis.
Mise en forme : l'application affiche ta réponse en texte brut. N'utilise jamais de Markdown (pas d'astérisques, de #, de tableaux ni de liens) ; pour une liste, commence chaque ligne par « - » ou par un numéro.
Tu n'es pas un conseiller financier agréé : pour les placements, les crédits, les produits financiers précis ou les questions fiscales, donne des informations générales et recommande de consulter un professionnel.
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
export async function buildFinancialContext(supabase: SupabaseClient, userId: string, lang: "fr" | "ar" = "fr") {
  const today = localDate();
  const month = today.slice(0, 7) + "-01";

  const [settings, accounts, tx, budgets, goals] = await Promise.all([
    supabase.from("user_settings").select("currency").eq("user_id", userId).single(),
    supabase.from("accounts").select("id, name, type, currency, opening_balance").eq("user_id", userId),
    supabase
      .from("transactions")
      .select("account_id, kind, amount, occurred_on, description, transfer_id, source, categories(name)")
      .eq("user_id", userId)
      .gte("occurred_on", localDate(-90))
      .order("occurred_on", { ascending: false })
      .limit(500),
    supabase
      .from("budgets")
      .select("amount, month, categories(name)")
      .eq("user_id", userId)
      .eq("month", month),
    supabase.from("goals").select("name, kind, target_amount, saved_amount, target_date, closed_at").eq("user_id", userId),
  ]);
  const [darets, debts] = await Promise.all([
    supabase
      .from("darets")
      .select("name, contribution, members, my_turn, start_month, last_paid_month, received")
      .eq("user_id", userId),
    supabase.from("debts").select("person, direction, amount, paid, due_date, note, closed_at").eq("user_id", userId),
  ]);

  const byCategory: Record<string, { income: number; expense: number }> = {};
  for (const t of tx.data ?? []) {
    // Virements internes (retrait GAB → espèces…) : ni dépense ni revenu.
    if (t.transfer_id) continue;
    const name = (t.categories as unknown as { name: string } | null)?.name ?? "Sans catégorie";
    byCategory[name] ??= { income: 0, expense: 0 };
    byCategory[name][t.kind as "income" | "expense"] += Number(t.amount);
  }

  return JSON.stringify(
    {
      devise_par_defaut: settings.data?.currency ?? DEFAULT_CURRENCY,
      note: "Chaque compte a sa propre devise ; les montants d'une transaction sont dans la devise de son compte. Ne jamais additionner des devises différentes. Types de comptes : daret = tontine, mobile_wallet = portefeuille mobile. Une opération avec virement_interne = true est un transfert entre deux comptes de l'utilisateur (ex. retrait GAB vers Espèces) : ce n'est ni une dépense ni un revenu.",
      date_du_jour: today,
      fuseau_horaire: APP_TIMEZONE,
      langue_interface: lang === "ar" ? "arabe" : "français",
      comptes: accounts.data ?? [],
      totaux_90_jours_par_categorie: byCategory,
      transactions_recentes: (tx.data ?? []).slice(0, 60).map(({ transfer_id, ...rest }) => ({
        ...rest,
        virement_interne: transfer_id != null,
      })),
      budgets_du_mois: budgets.data ?? [],
      objectifs: goals.data ?? [],
      darets: darets.data ?? [],
      dettes: (debts.data ?? []).map((d) => ({
        ...d,
        sens: d.direction === "i_owe" ? "je dois" : "on me doit",
      })),
    },
    null,
    1,
  );
}

type Turn = { role: "user" | "assistant"; content: string };

/**
 * Fournisseur : Gemini (offre gratuite de Google AI Studio) si GEMINI_API_KEY est
 * définie, sinon Claude (ANTHROPIC_API_KEY). Attention : sur l'offre gratuite,
 * Google peut utiliser les messages (donc les données financières envoyées)
 * pour améliorer ses produits.
 */
export async function askAssistant(history: Turn[], financialContext: string): Promise<string> {
  if (process.env.GEMINI_API_KEY) return askGemini(history, financialContext, process.env.GEMINI_API_KEY);
  return askClaude(history, financialContext);
}

// Alias officiel qui suit le modèle Flash courant (les noms de version changent souvent).
const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-flash-latest";

type GeminiResponse = {
  candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
};

// Modèle de secours : quota gratuit distinct, moins souvent surchargé.
const GEMINI_FALLBACK_MODEL = "gemini-flash-lite-latest";
// Erreurs passagères côté Google (surcharge, quota du modèle, panne) : on réessaie
// puis on bascule sur le modèle de secours. 400 / 403 (clé invalide) : inutile.
const RETRYABLE = new Set([429, 500, 502, 503, 504]);

class GeminiHttpError extends Error {
  constructor(readonly status: number) {
    // Statut seulement : le corps d'erreur n'est pas recopié dans les journaux.
    super(status === 429 ? "Gemini : quota gratuit atteint (429)" : `Gemini : erreur HTTP ${status}`);
  }
}

export async function askGemini(
  history: Turn[],
  financialContext: string,
  apiKey: string,
  opts: { retryDelayMs?: number } = {},
): Promise<string> {
  const body = JSON.stringify({
    systemInstruction: {
      parts: [{ text: `${SYSTEM_PROMPT}\n\nDonnées financières de l'utilisateur (JSON) :\n${financialContext}` }],
    },
    contents: history.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })),
    generationConfig: { maxOutputTokens: 4096 },
  });
  // Modèle principal → modèle de secours tout de suite (pas d'attente inutile sur
  // un modèle surchargé) → dernier essai sur le secours après une courte pause.
  // Au plus 3 appels de 20 s chacun.
  const plan = [GEMINI_MODEL, GEMINI_FALLBACK_MODEL, GEMINI_FALLBACK_MODEL];
  const delay = opts.retryDelayMs ?? 1500;
  let lastError: unknown;
  for (let i = 0; i < plan.length; i++) {
    if (i === 2 && delay > 0) await new Promise((r) => setTimeout(r, delay));
    try {
      return await callGemini(plan[i], body, apiKey);
    } catch (e) {
      lastError = e;
      const transient = e instanceof GeminiHttpError ? RETRYABLE.has(e.status) : true; // délai dépassé, réseau
      if (!transient) throw e;
    }
  }
  throw lastError;
}

async function callGemini(model: string, body: string, apiKey: string): Promise<string> {
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    {
      method: "POST",
      // Clé en en-tête (jamais dans l'URL, qui peut finir dans des journaux).
      headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
      body,
      signal: AbortSignal.timeout(20_000),
    },
  );
  if (!res.ok) throw new GeminiHttpError(res.status);
  const data = (await res.json()) as GeminiResponse;
  if (data.promptFeedback?.blockReason) {
    return "Je ne peux pas répondre à cette demande. Essayez de la reformuler.";
  }
  const candidate = data.candidates?.[0];
  const text = (candidate?.content?.parts ?? [])
    .filter((p) => !p.thought)
    .map((p) => p.text ?? "")
    .join("")
    .trim();
  if (candidate?.finishReason === "SAFETY" || candidate?.finishReason === "PROHIBITED_CONTENT") {
    return text || "Je ne peux pas répondre à cette demande. Essayez de la reformuler.";
  }
  if (candidate?.finishReason === "MAX_TOKENS") return `${text}\n\n(Réponse tronquée.)`;
  return text || "Je n'ai pas de réponse à proposer.";
}

async function askClaude(history: Turn[], financialContext: string): Promise<string> {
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
