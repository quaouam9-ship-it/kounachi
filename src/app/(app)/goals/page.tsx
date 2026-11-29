import Link from "next/link";
import { ActionForm } from "@/components/action-form";
import { ConfirmButton } from "@/components/confirm-button";
import { IconBook, IconMoon, IconPlus, IconSheep, IconSun, IconTarget, IconTrash } from "@/components/icons";
import { requireUser } from "@/lib/auth";
import { DEFAULT_CURRENCY, formatMoney, localDate } from "@/lib/format";
import { fmt, intlLocale } from "@/lib/i18n/dict";
import { getDict, getLang } from "@/lib/i18n/server";
import { daysBetween, monthlyNeeded, seasonalOccasions, type GoalKind } from "@/lib/planning";
import { addToGoal, createGoal, deleteGoal } from "./actions";

const KIND_STYLE: Record<GoalKind, { Icon: typeof IconMoon; tone: string }> = {
  aid_adha: { Icon: IconSheep, tone: "gold" },
  ramadan: { Icon: IconMoon, tone: "ai" },
  rentree: { Icon: IconBook, tone: "" },
  summer: { Icon: IconSun, tone: "income" },
  custom: { Icon: IconTarget, tone: "" },
};

export default async function GoalsPage({ searchParams }: { searchParams: Promise<{ prepare?: string }> }) {
  const { supabase, user } = await requireUser();
  const [lang, t, { prepare }] = await Promise.all([getLang(), getDict(), searchParams]);
  const locale = intlLocale(lang);
  const today = localDate();
  const dateFmt = new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  const formatDate = (d: string) => dateFmt.format(new Date(`${d}T00:00:00Z`));

  const [{ data: goals }, { data: settings }] = await Promise.all([
    supabase
      .from("goals")
      .select("id, name, kind, target_amount, saved_amount, target_date")
      .eq("user_id", user.id)
      .order("target_date", { ascending: true, nullsFirst: false }),
    supabase.from("user_settings").select("currency").eq("user_id", user.id).single(),
  ]);
  const currency = settings?.currency ?? DEFAULT_CURRENCY;
  const money = (n: number) => formatMoney(n, currency, locale);

  const occasions = seasonalOccasions(today);
  const preset = occasions.find((o) => o.kind === prepare);

  return (
    <>
      <div className="page-head">
        <h1>{t.goals.title}</h1>
        <p>{t.goals.subtitle}</p>
      </div>

      <section className="card">
        <h2>{t.goals.occasions}</h2>
        <div className="occasions">
          {occasions.map((o) => {
            const { Icon, tone } = KIND_STYLE[o.kind];
            return (
              <Link key={o.kind} href={`/goals?prepare=${o.kind}#new-goal`} className="occasion">
                <span className={`chip-icon ${tone}`}><Icon /></span>
                <strong>{t.goals[o.kind]}</strong>
                {o.date && (
                  <span className="muted">
                    {fmt(t.goals.approxDate, { date: formatDate(o.date) })} · {fmt(t.goals.inDays, { days: daysBetween(today, o.date) })}
                  </span>
                )}
                <span className="occasion-cta"><IconPlus /> {t.goals.prepare}</span>
              </Link>
            );
          })}
        </div>
        <p className="muted" style={{ margin: "12px 0 0", fontSize: 12 }}>{t.goals.hijriNote}</p>
      </section>

      {goals?.length ? (
        <div className="grid">
          {goals.map((g) => {
            const { Icon, tone } = KIND_STYLE[(g.kind as GoalKind) ?? "custom"] ?? KIND_STYLE.custom;
            const target = Number(g.target_amount);
            const saved = Number(g.saved_amount);
            const pct = Math.min(100, Math.round((saved / target) * 100));
            const monthly = monthlyNeeded(g, today);
            const reached = saved >= target;
            return (
              <section className="card goal" key={g.id}>
                <div className="card-head">
                  <h2><span className={`chip-icon ${tone}`}><Icon /></span><span dir="auto">{g.name}</span></h2>
                  <form action={deleteGoal}>
                    <input type="hidden" name="id" value={g.id} />
                    <ConfirmButton
                      className="icon-btn"
                      label={t.goals.deleteGoal}
                      message={fmt(t.confirm.goal, { name: g.name })}
                    >
                      <IconTrash />
                    </ConfirmButton>
                  </form>
                </div>
                <p className="goal-amounts">
                  <strong>{money(saved)}</strong> <span className="muted">/ {money(target)}</span>
                </p>
                <div className="progress" aria-hidden="true"><i style={{ width: `${pct}%` }} /></div>
                {reached ? (
                  <p className="notice" style={{ marginTop: 12 }}>{t.goals.reached}</p>
                ) : (
                  <div className="goal-facts">
                    <span>{fmt(t.goals.remaining, { amount: money(target - saved) })}</span>
                    {g.target_date && (
                      <span>
                        {formatDate(g.target_date)} ·{" "}
                        {g.target_date < today ? t.goals.datePassed : fmt(t.goals.inDays, { days: daysBetween(today, g.target_date) })}
                      </span>
                    )}
                    {monthly !== null && <strong className="goal-monthly">{fmt(t.goals.monthly, { amount: money(monthly) })}</strong>}
                  </div>
                )}
                {!reached && (
                  <ActionForm action={addToGoal} className="inline-form">
                    <input type="hidden" name="id" value={g.id} />
                    <input
                      name="amount"
                      inputMode="decimal"
                      placeholder={monthly ? String(monthly).replace(".", ",") : "0,00"}
                      aria-label={t.goals.addMoney}
                      required
                    />
                    <button type="submit" className="income"><IconPlus /> {t.goals.addMoney}</button>
                  </ActionForm>
                )}
              </section>
            );
          })}
        </div>
      ) : (
        <section className="card empty">
          <span className="chip-icon gold"><IconSheep /></span>
          <p><strong>{t.goals.empty}</strong></p>
          <p>{t.goals.emptyHint}</p>
        </section>
      )}

      <section className="card" id="new-goal" style={{ marginTop: 20 }}>
        <h2><span className="chip-icon"><IconPlus /></span>{t.goals.newGoal}</h2>
        <ActionForm action={createGoal} key={prepare ?? "custom"}>
          <input type="hidden" name="kind" value={preset?.kind ?? "custom"} />
          <label>
            {t.goals.name}
            <input name="name" required maxLength={80} dir="auto" defaultValue={preset ? t.goals[preset.kind] : ""} />
          </label>
          <div className="row-2">
            <label>
              {t.goals.target} ({currency})
              <input name="target_amount" inputMode="decimal" required placeholder={t.goals.targetPlaceholder} />
            </label>
            <label>
              {t.goals.targetDate}
              <input name="target_date" type="date" defaultValue={preset?.date ?? ""} min={today} />
            </label>
          </div>
          <label>
            {t.goals.alreadySaved}
            <input name="saved_amount" inputMode="decimal" placeholder="0" />
          </label>
          <button type="submit"><IconPlus /> {t.goals.create}</button>
        </ActionForm>
      </section>
    </>
  );
}
