import Link from "next/link";
import { ActionForm, FieldError } from "@/components/action-form";
import { AmountInput } from "@/components/amount-input";
import { IconArchive, IconPlus, IconSheep } from "@/components/icons";
import { requireUser } from "@/lib/auth";
import { DEFAULT_CURRENCY, formatMoney, localDate } from "@/lib/format";
import { fmt, intlLocale } from "@/lib/i18n/dict";
import { getDict, getLang } from "@/lib/i18n/server";
import { daysBetween, seasonalOccasions } from "@/lib/planning";
import { savingsSuggestion } from "@/lib/savings";
import { createGoal } from "./actions";
import { GoalCard, KIND_STYLE, type Goal, type GoalAccount } from "./goal-card";

export default async function GoalsPage({ searchParams }: { searchParams: Promise<{ prepare?: string }> }) {
  const { supabase, user } = await requireUser();
  const [lang, t, { prepare }] = await Promise.all([getLang(), getDict(), searchParams]);
  const locale = intlLocale(lang);
  const today = localDate();
  const dateFmt = new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  const formatDate = (d: string) => dateFmt.format(new Date(`${d}T00:00:00Z`));

  const month = today.slice(0, 7);
  const [{ data: goals }, { data: settings }, { data: accounts }, { data: flows }, { data: deposits }] = await Promise.all([
    supabase
      .from("goals")
      .select("id, name, kind, target_amount, saved_amount, target_date, closed_at, auto_save_pct, account_id, status")
      .eq("user_id", user.id)
      .order("target_date", { ascending: true, nullsFirst: false }),
    supabase.from("user_settings").select("currency").eq("user_id", user.id).single(),
    supabase.from("accounts").select("id, name, currency").eq("user_id", user.id).eq("archived", false).order("created_at"),
    // Revenus du mois (sans transferts ni dettes) : base de l'épargne automatique.
    supabase.from("monthly_flows").select("currency, income").eq("user_id", user.id).eq("month", `${month}-01`),
    // Versements reliés à un objectif ce mois-ci (déjà épargné ce mois).
    supabase
      .from("transactions")
      .select("savings_goal_id, amount, kind")
      .eq("user_id", user.id)
      .not("savings_goal_id", "is", null)
      .gte("occurred_on", `${month}-01`),
  ]);
  const currency = settings?.currency ?? DEFAULT_CURRENCY;
  const allGoals = (goals ?? []) as Goal[];
  const activeGoals = allGoals.filter((g) => !g.closed_at);
  const closedGoals = allGoals.filter((g) => g.closed_at);
  const money = (n: number) => formatMoney(n, currency, locale);
  const goalAccounts = (accounts ?? []) as GoalAccount[];
  const monthIncome = Number((flows ?? []).find((f) => f.currency === currency)?.income ?? 0);
  const depositedThisMonth = new Map<string, number>();
  for (const d of deposits ?? []) {
    const sign = d.kind === "income" ? 1 : -1;
    depositedThisMonth.set(d.savings_goal_id!, (depositedThisMonth.get(d.savings_goal_id!) ?? 0) + sign * Number(d.amount));
  }
  const suggestionFor = (g: Goal) => savingsSuggestion(g, monthIncome, Math.max(0, depositedThisMonth.get(g.id) ?? 0));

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
            <GoalCard key={g.id} g={g} t={t} money={money} formatDate={formatDate} today={today} currency={currency} locale={locale} accounts={goalAccounts} suggestion={suggestionFor(g)} />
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
              <GoalCard key={g.id} g={g} t={t} money={money} formatDate={formatDate} today={today} currency={currency} locale={locale} accounts={goalAccounts} suggestion={suggestionFor(g)} />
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
              <AmountInput name="target_amount" required placeholder={t.goals.targetPlaceholder} /><FieldError name="target_amount" />
            </label>
            <label>
              {t.goals.targetDate}
              <input name="target_date" type="date" defaultValue={preset?.date ?? ""} min={today} /><FieldError name="target_date" />
            </label>
          </div>
          <label>
            {t.goals.alreadySaved}
            <AmountInput name="saved_amount" placeholder="0" /><FieldError name="saved_amount" />
          </label>
          <div className="row-2">
            <label>
              {t.goals.autoSave}
              <input name="auto_save_pct" inputMode="numeric" pattern="[0-9]*" maxLength={2} placeholder="10" aria-describedby="new-goal-pct" />
              <span id="new-goal-pct" className="muted small">{t.goals.autoSaveHint}</span>
              <FieldError name="auto_save_pct" />
            </label>
            <label>
              {t.goals.supportAccount}
              <select name="account_id" defaultValue="">
                <option value="">{t.goals.noSupport}</option>
                {goalAccounts.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.currency})</option>)}
              </select>
              <FieldError name="account_id" />
            </label>
          </div>
          <button type="submit"><IconPlus /> {t.goals.create}</button>
        </ActionForm>
      </section>
    </>
  );
}