import Link from "next/link";
import { IconChart } from "@/components/icons";
import { Money } from "@/components/money";
import { fmt, type Dict } from "@/lib/i18n/dict";
import { categoryStatus, monthComparison } from "@/lib/spending-insights";

export type CategorySpending = {
  id: string;
  label: string;
  spent: number;
  previous: number;
  limit: number | null;
};

/**
 * « Plafonds du mois » : dépenses par catégorie (sans transferts internes,
 * comptes archivés ni remboursements), jauge 8 px par rapport au plafond,
 * pastille Alerte (≥ 80 %) ou Danger (dépassé), évolution sur un mois.
 */
export function SpendingCard({
  rows,
  monthTotal,
  previousTotal,
  currency,
  locale,
  t,
}: {
  rows: CategorySpending[];
  monthTotal: number;
  previousTotal: number;
  currency: string;
  locale: string;
  t: Dict;
}) {
  const b = t.budgets;
  const money = (n: number) => <Money value={n} currency={currency} locale={locale} />;
  const trend = (current: number, previous: number) => {
    const cmp = monthComparison(current, previous);
    if (!cmp) return current > 0 ? b.newThisMonth : null;
    if (cmp.direction === "same") return b.sameAsLast;
    return fmt(b.vsLastMonth, { sign: cmp.pct > 0 ? "+" : "−", pct: Math.abs(cmp.pct) });
  };
  const totalTrend = monthComparison(monthTotal, previousTotal);
  const limited = rows.filter((r) => r.limit).sort((a, z) => z.spent / z.limit! - a.spent / a.limit!);
  const others = rows.filter((r) => !r.limit && r.spent > 0).sort((a, z) => z.spent - a.spent).slice(0, 3);

  return (
    <section className="card spending-card">
      <div className="card-head">
        <h2><span className="chip-icon ai"><IconChart /></span>{b.title}</h2>
        <Link href="/categories" className="manage-link">{b.manage}</Link>
      </div>
      <p className="spending-total">
        <span>{fmt(b.monthTotal, { amount: "" }).replace(/\s*:?\s*$/, "")}</span>{" "}
        <strong>{money(monthTotal)}</strong>
        {totalTrend && totalTrend.direction !== "same" && (
          <span className={`badge ${totalTrend.direction === "up" ? "gold" : "ok"}`}>
            {fmt(b.vsLastMonth, { sign: totalTrend.pct > 0 ? "+" : "−", pct: Math.abs(totalTrend.pct) })}
          </span>
        )}
      </p>

      {limited.length === 0 && <p className="muted small" style={{ margin: 0 }}>{b.empty}</p>}
      <ul className="spending-list">
        {limited.map((r) => {
          const st = categoryStatus(r.spent, r.limit!);
          const tone = st.level === "over" ? "terra" : st.level === "near" ? "amber" : "";
          const tr = trend(r.spent, r.previous);
          return (
            <li key={r.id} className="spending-item">
              <div className="spending-head">
                <strong dir="auto">{r.label}</strong>
                <span className="muted small">{money(r.spent)} / {money(r.limit!)}</span>
              </div>
              <div className={`progress ${tone}`} aria-hidden="true"><i style={{ width: `${st.gauge}%` }} /></div>
              <div className="item-tags">
                {st.level === "over" ? (
                  <span className="badge expense">{fmt(b.over, { amount: "" }).trim()} <Money value={-st.remaining} currency={currency} locale={locale} /></span>
                ) : (
                  <>
                    <span className="badge">{fmt(b.left, { amount: "" }).trim()} <Money value={st.remaining} currency={currency} locale={locale} /></span>
                    {st.level === "near" && <span className="badge gold">{b.near}</span>}
                  </>
                )}
                {tr && <span className="muted small">{tr}</span>}
              </div>
            </li>
          );
        })}
        {others.map((r) => (
          <li key={r.id} className="spending-item">
            <div className="spending-head">
              <strong dir="auto">{r.label}</strong>
              <span className="muted small">{money(r.spent)}</span>
            </div>
            <div className="item-tags">
              <span className="badge">{b.noLimit}</span>
              {trend(r.spent, r.previous) && <span className="muted small">{trend(r.spent, r.previous)}</span>}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
