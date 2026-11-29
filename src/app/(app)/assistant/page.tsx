import Link from "next/link";
import { ConfirmButton } from "@/components/confirm-button";
import { IconChat, IconLock, IconPlus, IconSparkles, IconTrash } from "@/components/icons";
import { requireUser } from "@/lib/auth";
import { fmt } from "@/lib/i18n/dict";
import { getDict } from "@/lib/i18n/server";
import { deleteConversation, sendMessage } from "./actions";
import { SubmitButton, SuggestionButton } from "./submit-button";

const UUID_RE = /^[0-9a-f-]{36}$/i;
const DAILY_LIMIT = 30;

export default async function AssistantPage({
  searchParams,
}: {
  searchParams: Promise<{ c?: string; error?: string }>;
}) {
  const { supabase, user } = await requireUser();
  const t = await getDict();
  const errors: Record<string, string> = {
    quota: t.assistant.errorQuota,
    service: t.assistant.errorService,
    message: t.assistant.errorMessage,
  };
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
        <Link href="/assistant" className="btn secondary new-conv"><IconPlus /> {t.assistant.newConversation}</Link>
        {conversations?.length ? (
          <ul className="conv-list">
            {conversations.map((conv) => (
              <li key={conv.id}>
                <Link
                  href={`/assistant?c=${conv.id}`}
                  aria-current={conv.id === current ? "page" : undefined}
                  dir="auto"
                  title={conv.title}
                >
                  <IconChat className="conv-icon" />
                  <span className="conv-title">{conv.title}</span>
                </Link>
                <form action={deleteConversation}>
                  <input type="hidden" name="id" value={conv.id} />
                  {/* Après suppression d'une autre conversation, on reste sur celle ouverte. */}
                  {current && current !== conv.id && <input type="hidden" name="stay" value={current} />}
                  <ConfirmButton
                    className="icon-btn conv-del"
                    label={`${t.assistant.deleteConversation} : ${conv.title}`}
                    title={t.confirm.conversation}
                    message={`« ${conv.title} »`}
                  >
                    <IconTrash />
                  </ConfirmButton>
                </form>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted" style={{ textAlign: "center", margin: "14px 0 0" }}>{t.assistant.noConversation}</p>
        )}
      </aside>

      <section className="card chat-panel">
        <header className="chat-header">
          <span className="ai-orb"><IconSparkles /></span>
          <div style={{ flex: 1 }}>
            <h2>{t.assistant.title}</h2>
            <p><IconLock className="inline-icon" /> {t.assistant.privacy}</p>
          </div>
          {current && (
            <form action={deleteConversation}>
              <input type="hidden" name="id" value={current} />
              <ConfirmButton
                className="icon-btn"
                label={t.assistant.deleteConversation}
                message={t.confirm.conversation}
              >
                <IconTrash />
              </ConfirmButton>
            </form>
          )}
        </header>

        <div className="chat">
          {messages?.length ? (
            // dir="auto" : chaque message s'affiche dans le bon sens (arabe ou français).
            messages.map((m) => <div key={m.id} className={`msg ${m.role}`} dir="auto">{m.content}</div>)
          ) : (
            <div className="empty" style={{ margin: "auto" }}>
              <span className="chip-icon ai"><IconSparkles /></span>
              <p><strong>{t.assistant.emptyTitle}</strong></p>
              <p>{t.assistant.emptyHint}</p>
              <div className="suggestions">
                {t.assistant.suggestions.map((s) => (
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
            dir="auto"
            placeholder={t.assistant.placeholder}
            aria-label={t.assistant.yourMessage}
          />
          {error && errors[error] && <p className="error" role="alert">{errors[error]}</p>}
          <div className="composer-row">
            <span className="quota">
              <span className="quota-bar" aria-hidden="true">
                <i style={{ width: `${Math.min(100, (used / DAILY_LIMIT) * 100)}%` }} />
              </span>
              {fmt(t.assistant.quota, { used, limit: DAILY_LIMIT })}
            </span>
            <SubmitButton />
          </div>
        </form>
      </section>
    </div>
  );
}
