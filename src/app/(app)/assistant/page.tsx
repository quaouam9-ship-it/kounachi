import Link from "next/link";
import { IconChat, IconLock, IconPlus, IconSparkles, IconTrash } from "@/components/icons";
import { requireUser } from "@/lib/auth";
import { deleteConversation, sendMessage } from "./actions";
import { SubmitButton, SuggestionButton } from "./submit-button";

const UUID_RE = /^[0-9a-f-]{36}$/i;
const DAILY_LIMIT = 30;

const ERRORS: Record<string, string> = {
  quota: "Limite quotidienne atteinte (30 questions sur 24 h). Réessayez plus tard.",
  service: "L'assistant est momentanément indisponible. Réessayez dans un instant.",
  message: "Le message doit contenir entre 1 et 4 000 caractères.",
};

const SUGGESTIONS = [
  "Où part mon argent ce mois-ci ?",
  "Combien mettre de côté chaque mois pour l'Aïd ?",
  "Aide-moi à calculer ma zakat",
  "Prépare mon budget pour Ramadan",
  "Chhal sreft had chhar ?",
];

export default async function AssistantPage({
  searchParams,
}: {
  searchParams: Promise<{ c?: string; error?: string }>;
}) {
  const { supabase, user } = await requireUser();
  const { c, error } = await searchParams;
  const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const { count: usedToday } = await supabase
    .from("ai_requests")
    .select("id", { count: "exact", head: true })
    .eq("user_id", user.id)
    .gt("created_at", since);
  const current = c && UUID_RE.test(c) ? c : undefined;
  const used = usedToday ?? 0;

  const { data: conversations } = await supabase
    .from("ai_conversations")
    .select("id, title")
    .eq("user_id", user.id)
    .order("updated_at", { ascending: false })
    .limit(50);

  const { data: messages } = current
    ? await supabase
        .from("ai_messages")
        .select("id, role, content")
        .eq("conversation_id", current)
        .eq("user_id", user.id)
        .order("created_at")
    : { data: [] };

  return (
    <div className="chat-layout">
      <aside className="card">
        <Link href="/assistant" className="btn secondary new-conv"><IconPlus /> Nouvelle conversation</Link>
        {conversations?.length ? (
          <ul className="conv-list">
            {conversations.map((conv) => (
              <li key={conv.id}>
                <Link href={`/assistant?c=${conv.id}`} aria-current={conv.id === current ? "page" : undefined}>
                  <IconChat className="conv-icon" />
                  {conv.title}
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted" style={{ textAlign: "center", margin: "14px 0 0" }}>Aucune conversation.</p>
        )}
      </aside>

      <section className="card chat-panel">
        <header className="chat-header">
          <span className="ai-orb"><IconSparkles /></span>
          <div style={{ flex: 1 }}>
            <h2>Assistant financier</h2>
            <p><IconLock className="inline-icon" /> Privé : il ne voit que vos propres données.</p>
          </div>
          {current && (
            <form action={deleteConversation}>
              <input type="hidden" name="id" value={current} />
              <button type="submit" className="icon-btn" aria-label="Supprimer cette conversation" title="Supprimer cette conversation">
                <IconTrash />
              </button>
            </form>
          )}
        </header>

        <div className="chat">
          {messages?.length ? (
            messages.map((m) => <div key={m.id} className={`msg ${m.role}`}>{m.content}</div>)
          ) : (
            <div className="empty" style={{ margin: "auto" }}>
              <span className="chip-icon ai"><IconSparkles /></span>
              <p><strong>Posez une question sur vos finances</strong></p>
              <p>Dépenses, budget, épargne, zakat, Aïd : l'assistant analyse vos comptes. Il comprend aussi la darija.</p>
              <div className="suggestions">
                {SUGGESTIONS.map((s) => (
                  <form key={s} action={sendMessage}>
                    <input type="hidden" name="message" value={s} />
                    <SuggestionButton text={s} />
                  </form>
                ))}
              </div>
            </div>
          )}
        </div>

        <form action={sendMessage} className="composer">
          {current && <input type="hidden" name="conversation_id" value={current} />}
          <textarea
            name="message"
            required
            maxLength={4000}
            placeholder="Posez votre question en français, en darija ou en arabe…"
            aria-label="Votre message"
          />
          {error && ERRORS[error] && <p className="error" role="alert">{ERRORS[error]}</p>}
          <div className="composer-row">
            <span className="quota">
              <span className="quota-bar" aria-hidden="true">
                <i style={{ width: `${Math.min(100, (used / DAILY_LIMIT) * 100)}%` }} />
              </span>
              {used} / {DAILY_LIMIT} questions sur 24 h
            </span>
            <SubmitButton />
          </div>
        </form>
      </section>
    </div>
  );
}
