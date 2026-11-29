import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { deleteConversation, sendMessage } from "./actions";
import { SubmitButton } from "./submit-button";

const UUID_RE = /^[0-9a-f-]{36}$/i;

const ERRORS: Record<string, string> = {
  quota: "Limite quotidienne atteinte (30 questions sur 24 h). Réessayez plus tard.",
  service: "L'assistant est momentanément indisponible. Réessayez dans un instant.",
  message: "Le message doit contenir entre 1 et 4 000 caractères.",
};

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
        <h2>Conversations</h2>
        <p><Link href="/assistant">+ Nouvelle conversation</Link></p>
        <ul className="conv-list">
          {conversations?.map((conv) => (
            <li key={conv.id}>
              <Link href={`/assistant?c=${conv.id}`} aria-current={conv.id === current ? "page" : undefined}>
                {conv.title}
              </Link>
            </li>
          ))}
        </ul>
      </aside>

      <section className="card">
        <h2>Assistant financier</h2>
        <p className="muted">
          Vos conversations sont privées : seul votre compte peut les lire. L'assistant ne voit que
          vos propres données.
        </p>
        <div className="chat">
          {messages?.map((m) => (
            <div key={m.id} className={`msg ${m.role}`}>{m.content}</div>
          ))}
        </div>
        <form action={sendMessage} className="stack" style={{ marginTop: 12 }}>
          {current && <input type="hidden" name="conversation_id" value={current} />}
          <textarea
            name="message"
            required
            maxLength={4000}
            placeholder="Ex. : Où sont passées mes dépenses ce mois-ci ?"
          />
          {error && ERRORS[error] && <p className="error" role="alert">{ERRORS[error]}</p>}
          <SubmitButton />
          <p className="muted">{usedToday ?? 0} / 30 questions utilisées sur les dernières 24 h.</p>
        </form>
        {current && (
          <form action={deleteConversation} style={{ marginTop: 8 }}>
            <input type="hidden" name="id" value={current} />
            <button type="submit" className="secondary">Supprimer cette conversation</button>
          </form>
        )}
      </section>
    </div>
  );
}
