"use client";

import { useEffect, useState } from "react";
import { useI18n } from "@/components/i18n-provider";
import { IconArrowDown, IconArrowUp, IconLock, IconWifiOff } from "@/components/icons";
import { localDate } from "@/lib/format";
import { fmt } from "@/lib/i18n/dict";
import { addPending, readPending } from "@/lib/offline-queue";

export function OfflineForm() {
  const { t } = useI18n();
  const [count, setCount] = useState(0);
  const [saved, setSaved] = useState(false);
  const [kind, setKind] = useState<"income" | "expense">("expense");
  const [formKey, setFormKey] = useState(0);

  useEffect(() => setCount(readPending().length), []);

  return (
    <section className="card quick-add">
      <h1 className="quick-title"><IconWifiOff className="inline-icon-lg" /> {t.offline.title}</h1>
      <p className="muted" style={{ marginTop: 0 }}>{t.offline.intro}</p>

      <form
        key={formKey}
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          const amount = String(data.get("amount") ?? "").trim();
          if (!/^\d+([.,]\d{1,2})?$/.test(amount)) return;
          addPending({
            kind,
            amount,
            description: String(data.get("description") ?? "").slice(0, 200),
            date: String(data.get("date") || localDate()),
          });
          setCount(readPending().length);
          setSaved(true);
          setFormKey((k) => k + 1);
        }}
      >
        <div className="segmented" role="radiogroup">
          <input type="radio" id="off-expense" checked={kind === "expense"} onChange={() => setKind("expense")} />
          <label htmlFor="off-expense" className="seg-expense"><IconArrowUp /> {t.dashboard.expense}</label>
          <input type="radio" id="off-income" checked={kind === "income"} onChange={() => setKind("income")} />
          <label htmlFor="off-income" className="seg-income"><IconArrowDown /> {t.dashboard.income}</label>
        </div>
        <input
          name="amount"
          className="amount-input"
          inputMode="decimal"
          placeholder="0,00"
          aria-label={t.dashboard.amount}
          pattern="[0-9]+([.,][0-9]{1,2})?"
          required
          autoFocus
        />
        <label>
          {t.quickAdd.note}
          <input name="description" maxLength={200} dir="auto" placeholder={t.dashboard.descriptionPlaceholder} />
        </label>
        <label>
          {t.dashboard.date}
          <input name="date" type="date" defaultValue={localDate()} />
        </label>
        {saved && <p className="notice">{t.offline.saved}</p>}
        <button type="submit" className="btn-block big-btn">{t.common.save}</button>
      </form>

      {count > 0 && <p className="badge" style={{ marginTop: 14 }}>{fmt(t.offline.pending, { count })}</p>}
      <p className="auth-foot" style={{ marginTop: 16 }}>
        <IconLock /> <span>{t.offline.privacy}</span>
      </p>
      <p style={{ textAlign: "center" }}><a href="/dashboard">{t.offline.backToApp}</a></p>
    </section>
  );
}
