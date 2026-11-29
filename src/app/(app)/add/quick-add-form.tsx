"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect, useState } from "react";
import { ConfirmButton } from "@/components/confirm-button";
import { useI18n } from "@/components/i18n-provider";
import { IconArrowDown, IconArrowUp } from "@/components/icons";
import { fmt } from "@/lib/i18n/dict";
import { readPending, removePending, type PendingEntry } from "@/lib/offline-queue";
import { addTransaction, type AddState } from "./actions";

type Category = { id: string; kind: "income" | "expense"; label: string };
const VISIBLE = 6;

export function QuickAddForm({
  accounts,
  categories,
  defaultAccountId,
  today,
  processOffline,
}: {
  accounts: { id: string; name: string; currency: string }[];
  categories: Category[];
  defaultAccountId: string;
  today: string;
  processOffline: boolean;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const [state, action, pending] = useActionState(addTransaction, {} as AddState);
  const [queue, setQueue] = useState<PendingEntry[]>([]);
  const current = processOffline ? queue[0] : undefined;
  const [kind, setKind] = useState<"income" | "expense">("expense");
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    if (processOffline) setQueue(readPending());
  }, [processOffline]);

  useEffect(() => {
    if (current) setKind(current.kind);
  }, [current]);

  // Après un enregistrement réussi : saisie hors connexion suivante, ou retour à l'accueil.
  useEffect(() => {
    if (!state.ok) return;
    if (current) {
      removePending(current.id);
      const rest = readPending();
      setQueue(rest);
      if (rest.length) return;
    }
    router.push("/dashboard?added=1");
    router.refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.at]);

  const forKind = categories.filter((c) => c.kind === kind);
  const shown = showAll ? forKind : forKind.slice(0, VISIBLE);

  return (
    <section className="card quick-add">
      <h1 className="quick-title">{t.quickAdd.title}</h1>

      {current && (
        <div className="notice" style={{ marginBottom: 14, display: "grid", gap: 4 }}>
          <strong>{fmt(t.quickAdd.pendingBanner, { count: queue.length })}</strong>
          <span>{t.quickAdd.pendingHint}</span>
        </div>
      )}

      <form action={action} className="stack" key={current?.id ?? "new"}>
        <div className="segmented" role="radiogroup" aria-label={t.dashboard.type}>
          <input
            type="radio" id="qa-expense" name="kind" value="expense"
            checked={kind === "expense"} onChange={() => setKind("expense")}
          />
          <label htmlFor="qa-expense" className="seg-expense"><IconArrowUp /> {t.dashboard.expense}</label>
          <input
            type="radio" id="qa-income" name="kind" value="income"
            checked={kind === "income"} onChange={() => setKind("income")}
          />
          <label htmlFor="qa-income" className="seg-income"><IconArrowDown /> {t.dashboard.income}</label>
        </div>

        <input
          name="amount"
          className="amount-input"
          inputMode="decimal"
          autoComplete="off"
          placeholder="0,00"
          aria-label={t.dashboard.amount}
          defaultValue={current?.amount ?? ""}
          pattern="[0-9]+([.,][0-9]{1,2})?"
          required
          autoFocus
        />

        <fieldset className="chips" aria-label={t.dashboard.category}>
          <legend className="field-label">{t.dashboard.category}</legend>
          {shown.map((c) => (
            <span key={c.id}>
              <input type="radio" id={`cat-${c.id}`} name="category_id" value={c.id} />
              <label htmlFor={`cat-${c.id}`}>{c.label}</label>
            </span>
          ))}
          <span>
            <input type="radio" id="cat-none" name="category_id" value="" />
            <label htmlFor="cat-none">{t.quickAdd.noCategory}</label>
          </span>
          {!showAll && forKind.length > VISIBLE && (
            <button type="button" className="ghost" onClick={() => setShowAll(true)}>
              {t.quickAdd.allCategories} ({forKind.length})
            </button>
          )}
        </fieldset>

        <div className="row-2">
          <label>
            {t.dashboard.account}
            <select name="account_id" defaultValue={defaultAccountId} required>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>{a.name} ({a.currency})</option>
              ))}
            </select>
          </label>
          <label>
            {t.dashboard.date}
            <input name="occurred_on" type="date" defaultValue={current?.date ?? today} required />
          </label>
        </div>

        <label>
          {t.quickAdd.note}
          <input
            name="description"
            maxLength={200}
            dir="auto"
            placeholder={t.dashboard.descriptionPlaceholder}
            defaultValue={current?.description ?? ""}
          />
        </label>

        {state.error && <p className="error" role="alert">{state.error}</p>}
        <button type="submit" className="btn-block big-btn" disabled={pending}>
          {current ? t.quickAdd.validatePending : t.common.save}
        </button>
        {current && (
          <ConfirmButton
            className="link-btn"
            message={t.confirm.pending}
            onConfirm={() => {
              removePending(current.id);
              const rest = readPending();
              setQueue(rest);
              if (!rest.length) router.push("/dashboard");
            }}
          >
            {t.quickAdd.skipPending}
          </ConfirmButton>
        )}
      </form>
    </section>
  );
}
