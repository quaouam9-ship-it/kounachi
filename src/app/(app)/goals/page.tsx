import Link from "next/link";
import { ActionForm, FieldError } from "@/components/action-form";
import { IconArchive, IconPlus, IconSheep } from "@/components/icons";
import { requireUser } from "@/lib/auth";
import { DEFAULT_CURRENCY, formatMoney, localDate } from "@/lib/format";
import { fmt, intlLocale } from "@/lib/i18n/dict";
import { getDict, getLang } from "@/lib/i18n/server";
import { daysBetween, seasonalOccasions } from "@/lib/planning";
import { createGoal } from "./actions";
import { GoalCard, KIND_STYLE, type Goal } from "./goal-card";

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
      .select("id, name, kind, target_amount, saved_amount, target_date, closed_at")
      .eq("user_id", user.id)
      .order("target_date", { ascending: true, nullsFirst: false }),
    supabase.from("user_settings").select("currency").eq("user_id", user.id).single(),
  ]);
  const currency = settings?.currency ?? DEFAULT_CURRENCY;
  const allGoals = (goals ?? []) as Goal[];
  const activeGoals = allGoals.filter((g) => !g.closed_at);
  const closedGoals = allGoals.filter((g) => g.closed_at);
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

      {activeGoals.length ? (
        <div className="grid">
          {activeGoals.map((g) => (
            <GoalCard key={g.id} g={g} t={t} money={money} formatDate={formatDate} today={today} currency={currency} locale={locale} />
          ))}
        </div>
      ) : (
        <section className="card empty">
          <span className="chip-icon gold"><IconSheep /></span>
          <p><strong>{t.goals.empty}</strong></p>
          <p>{t.goals.emptyHint}</p>
        </section>
      )}

      {closedGoals.length > 0 && (
        <details className="card archived-section" style={{ marginTop: 20 }}>
          <summary>
            <span className="chip-icon"><IconArchive /></span>
            {fmt(t.goals.closedSection, { count: closedGoals.length })}
          </summary>
          <div className="grid" style={{ marginTop: 14 }}>
            {closedGoals.map((g) => (
              <GoalCard key={g.id} g={g} t={t} money={money} formatDate={formatDate} today={today} currency={currency} locale={locale} />
            ))}
          </div>
        </details>
      )}

      <section className="card" id="new-goal" style={{ marginTop: 20 }}>
        <h2><span className="chip-icon"><IconPlus /></span>{t.goals.newGoal}</h2>
        <ActionForm action={createGoal} key={prepare ?? "custom"}>
          <input type="hidden" name="kind" value={preset?.kind ?? "custom"} />
          <label>
            {t.goals.name}
            <input name="name" required maxLength={80} dir="auto" defaultValue={preset ? t.goals[preset.kind] : ""} /><FieldError name="name" />
          </label>
          <div className="row-2">
            <label>
              {t.goals.target} ({currency})
              <input name="target_amount" inputMode="decimal" required placeholder={t.goals.targetPlaceholder} /><FieldError name="target_amount" />
            </label>
            <label>
              {t.goals.targetDate}
              <input name="target_date" type="date" defaultValue={preset?.date ?? ""} min={today} /><FieldError name="target_date" />
            </label>
          </div>
          <label>
            {t.goals.alreadySaved}
            <input name="saved_amount" inputMode="decimal" placeholder="0" /><FieldError name="saved_amount" />
          </label>
          <button type="submit"><IconPlus /> {t.goals.create}</button>
        </ActionForm>
      </section>
    </>
  );
}