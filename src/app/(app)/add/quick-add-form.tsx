"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useId, useRef, useState, useTransition } from "react";
import { fieldErrorId, useFieldInvalid } from "@/components/action-form";
import { ConfirmButton } from "@/components/confirm-button";
import { useI18n } from "@/components/i18n-provider";
import { IconArrowDown, IconArrowUp, IconCamera, IconSparkles } from "@/components/icons";
import { fmt } from "@/lib/i18n/dict";
import { compressPhoto } from "@/lib/image";
import { readPending, removePending, type PendingEntry } from "@/lib/offline-queue";
import { addTransaction, removeTransaction, type AddState } from "./actions";
import { scanReceipt, type ScanResult } from "./scan-action";

type Category = { id: string; kind: "income" | "expense"; label: string };
type Reading = NonNullable<ScanResult["reading"]>;
const VISIBLE = 6;

/** Opération existante en cours de modification. */
export type Editing = {
  id: string;
  kind: "income" | "expense";
  amount: string;
  date: string;
  description: string;
  category_id: string | null;
  account_id: string;
  debtPerson?: string | null;
  daretLink?: { role: "contribution" | "pot"; name: string; round: number } | null;
  transfer?: boolean;
};

export function QuickAddForm({
  accounts,
  categories,
  defaultAccountId,
  today,
  processOffline,
  editing,
  paste,
}: {
  accounts: { id: string; name: string; currency: string }[];
  categories: Category[];
  defaultAccountId: string;
  today: string;
  processOffline: boolean;
  editing?: Editing;
  /** « Coller un SMS bancaire » (lot G), proposé hors modification. */
  paste?: React.ReactNode;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const [state, action, pending] = useActionState(addTransaction, {} as AddState);
  const [, startTransition] = useTransition();
  const formId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const [dismissed, setDismissed] = useState(false);
  useEffect(() => setDismissed(false), [state]);
  const errorField = state.error && !dismissed ? state.field : undefined;
  const inlineField = errorField === "amount" || errorField === "occurred_on" ? errorField : undefined;
  useFieldInvalid(formRef, formId, errorField, !!errorField, !!inlineField);
  const [queue, setQueue] = useState<PendingEntry[]>([]);
  const current = processOffline ? queue[0] : undefined;
  const [kind, setKind] = useState<"income" | "expense">(editing?.kind ?? "expense");
  const [showAll, setShowAll] = useState(false);

  // Lecture d'une photo par l'IA.
  const fileInput = useRef<HTMLInputElement>(null);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string>();
  const [reading, setReading] = useState<(Reading & { key: number }) | null>(null);
  const [preview, setPreview] = useState<string>();

  useEffect(() => {
    if (processOffline) setQueue(readPending());
  }, [processOffline]);

  useEffect(() => {
    if (current) setKind(current.kind);
  }, [current]);

  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  // Après un enregistrement réussi : saisie hors connexion suivante, ou retour à l'accueil.
  useEffect(() => {
    if (!state.ok) return;
    if (current) {
      removePending(current.id);
      const rest = readPending();
      setQueue(rest);
      if (rest.length) return;
    }
    router.push(editing ? "/dashboard" : "/dashboard?added=1");
    router.refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.at]);

  async function onPhoto(file: File | undefined) {
    if (!file) return;
    setScanError(undefined);
    setReading(null);
    setScanning(true);
    try {
      const photo = await compressPhoto(file);
      setPreview(URL.createObjectURL(photo));
      const data = new FormData();
      data.append("photo", photo);
      const result = await scanReceipt(data);
      if (result.error || !result.reading) {
        setScanError(result.error ?? t.receipt.unreadable);
      } else {
        setKind(result.reading.kind);
        setShowAll(false);
        setReading({ ...result.reading, key: Date.now() });
      }
    } catch {
      setScanError(t.assistant.errorService);
    } finally {
      setScanning(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  // Valeurs pré-remplies : opération modifiée, photo lue, ou saisie faite hors connexion.
  const prefill = editing
    ? { amount: editing.amount, date: editing.date, description: editing.description }
    : reading
      ? { amount: reading.amount, date: reading.date, description: reading.description }
      : { amount: current?.amount ?? "", date: current?.date ?? today, description: current?.description ?? "" };
  const accountId = editing?.account_id ?? reading?.account_id ?? defaultAccountId;
  const categoryId = editing?.category_id ?? reading?.category_id ?? null;

  const forKind = categories.filter((c) => c.kind === kind);
  let shown = showAll ? forKind : forKind.slice(0, VISIBLE);
  // La catégorie proposée par l'IA est toujours visible.
  if (categoryId && !shown.some((c) => c.id === categoryId)) {
    const picked = forKind.find((c) => c.id === categoryId);
    if (picked) shown = [picked, ...shown];
  }

  return (
    <section className="card quick-add">
      <h1 className="quick-title">{editing ? t.quickAdd.editTitle : t.quickAdd.title}</h1>
      {editing?.transfer && (
        <p className="notice soft" role="note" style={{ marginBottom: 14 }} dir="auto">{t.quickAdd.transferLinked}</p>
      )}
      {editing?.daretLink && (
        <p className="notice soft" role="note" style={{ marginBottom: 14 }} dir="auto">
          {fmt(editing.daretLink.role === "pot" ? t.quickAdd.daretPotLinked : t.quickAdd.daretContributionLinked, editing.daretLink)}
        </p>
      )}
      {editing?.debtPerson && (
        <p className="notice" style={{ marginBottom: 14 }} dir="auto">
          {fmt(t.quickAdd.debtLinked, { person: editing.debtPerson })}
        </p>
      )}

      {current && !reading && (
        <div className="notice" style={{ marginBottom: 14, display: "grid", gap: 4 }}>
          <strong>{fmt(t.quickAdd.pendingBanner, { count: queue.length })}</strong>
          <span>{t.quickAdd.pendingHint}</span>
        </div>
      )}

      {!current && !editing && (
        <div className="scan-box">
          <input
            ref={fileInput}
            type="file"
            accept="image/*"
            capture="environment"
            hidden
            onChange={(e) => onPhoto(e.target.files?.[0])}
          />
          <button
            type="button"
            className="scan-btn"
            disabled={scanning}
            onClick={() => fileInput.current?.click()}
          >
            {preview ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={preview} alt="" className="scan-thumb" />
            ) : (
              <span className="scan-icon"><IconCamera /></span>
            )}
            <span className="scan-text">
              <strong>{scanning ? t.receipt.reading : preview ? t.receipt.retake : t.receipt.takePhoto}</strong>
              <span>{scanning ? "" : t.receipt.hint}</span>
            </span>
            {scanning && <span className="spinner" aria-hidden="true" />}
          </button>
          {scanError && <p className="error" role="alert">{scanError}</p>}
          {reading && (
            <div className={`scan-result conf-${reading.confidence}`} role="status">
              <strong><IconSparkles /> {t.receipt.done}</strong>
              <span className={`badge ${reading.confidence === "high" ? "ok" : reading.confidence === "medium" ? "gold" : "expense"}`}>{t.receipt[`confidence_${reading.confidence}`]}</span>
              {reading.warnings.length > 0 && (
                <ul>{reading.warnings.map((w) => <li key={w}>{w}</li>)}</ul>
              )}
            </div>
          )}
          <p className="muted small" style={{ margin: 0 }}>{t.receipt.privacy}</p>
        </div>
      )}

      {!current && !editing && paste}

      <form
        ref={formRef}
        action={action}
        className="stack"
        key={editing?.id ?? reading?.key ?? current?.id ?? "new"}
        onSubmit={(e) => {
          // Envoi manuel : en cas d'erreur, le montant saisi reste affiché.
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          startTransition(() => action(data));
        }}
        onInput={(e) => {
          if (errorField && (e.target as HTMLInputElement).name === errorField) setDismissed(true);
        }}
      >
        {editing && <input type="hidden" name="id" value={editing.id} />}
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
          defaultValue={prefill.amount}
          pattern="[0-9]+([.,][0-9]{1,2})?"
          required
          autoFocus={!reading && !editing}
        />
        {inlineField === "amount" && (
          <span id={fieldErrorId(formId, "amount")} className="field-error" role="alert">{state.error}</span>
        )}

        <fieldset className="chips" aria-label={t.dashboard.category}>
          <legend className="field-label">{t.dashboard.category}</legend>
          {shown.map((c) => (
            <span key={c.id}>
              <input type="radio" id={`cat-${c.id}`} name="category_id" value={c.id} defaultChecked={c.id === categoryId} />
              <label htmlFor={`cat-${c.id}`}>{c.label}</label>
            </span>
          ))}
          <span>
            <input type="radio" id="cat-none" name="category_id" value="" />
            <label htmlFor="cat-none">{t.quickAdd.noCategory}</label>
          </span>
          {!showAll && forKind.length > shown.length && (
            <button type="button" className="ghost" onClick={() => setShowAll(true)}>
              {t.quickAdd.allCategories} ({forKind.length})
            </button>
          )}
          <Link href="/categories" className="chips-manage">{t.categoriesPage.manage}</Link>
        </fieldset>

        <div className="row-2">
          <label>
            {t.dashboard.account}
            <select name="account_id" defaultValue={accountId} required>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>{a.name} ({a.currency})</option>
              ))}
            </select>
          </label>
          <label>
            {t.dashboard.date}
            <input name="occurred_on" type="date" defaultValue={prefill.date} required />
            {inlineField === "occurred_on" && (
              <span id={fieldErrorId(formId, "occurred_on")} className="field-error" role="alert">{state.error}</span>
            )}
          </label>
        </div>

        <label>
          {t.quickAdd.note}
          <input
            name="description"
            maxLength={200}
            dir="auto"
            placeholder={t.dashboard.descriptionPlaceholder}
            defaultValue={prefill.description}
          />
        </label>

        {state.error && !inlineField && !dismissed && <p className="error" role="alert">{state.error}</p>}
        {(pending || scanning) && <p className="pending-note" role="status">{scanning ? t.receipt.reading : t.common.sending}</p>}
        <button type="submit" className="btn-block big-btn" disabled={pending || scanning}>
          {editing ? t.quickAdd.saveChanges : current ? t.quickAdd.validatePending : t.common.save}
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

      {editing && (
        <form action={removeTransaction} className="edit-delete">
          <input type="hidden" name="id" value={editing.id} />
          <ConfirmButton
            className="link-btn danger-link"
            message={fmt(editing.transfer ? t.confirm.transactionTransfer : editing.daretLink ? t.confirm.transactionDaret : t.confirm.transaction, {
              name: editing.description || (editing.kind === "income" ? t.dashboard.income : t.dashboard.expense),
              amount: `${editing.amount} ${accounts.find((a) => a.id === editing.account_id)?.currency ?? ""}`.trim(),
              daret: editing.daretLink?.name ?? "",
              round: editing.daretLink?.round ?? "",
            })}
          >
            {t.common.delete}
          </ConfirmButton>
        </form>
      )}
    </section>
  );
}
