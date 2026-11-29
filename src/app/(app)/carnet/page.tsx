import { ActionForm } from "@/components/action-form";
import { ConfirmButton } from "@/components/confirm-button";
import { IconArrowDown, IconArrowUp, IconCircleUsers, IconNotebook, IconPlus, IconTrash } from "@/components/icons";
import { requireUser } from "@/lib/auth";
import { DEFAULT_CURRENCY, formatMoney, localDate } from "@/lib/format";
import { fmt, intlLocale } from "@/lib/i18n/dict";
import { getDict, getLang } from "@/lib/i18n/server";
import { daretStatus, debtRemaining } from "@/lib/planning";
import {
  createDaret,
  createDebt,
  deleteDaret,
  deleteDebt,
  payDaret,
  receiveDaret,
  repayDebt,
} from "./actions";

export default async function CarnetPage() {
  const { supabase, user } = await requireUser();
  const [lang, t] = await Promise.all([getLang(), getDict()]);
  const c = t.carnet;
  const locale = intlLocale(lang);
  const today = localDate();

  const [{ data: darets }, { data: debts }, { data: accounts }, { data: settings }] = await Promise.all([
    supabase
      .from("darets")
      .select("id, name, contribution, members, my_turn, start_month, last_paid_month, received")
      .eq("user_id", user.id)
      .order("created_at"),
    supabase
      .from("debts")
      .select("id, person, direction, amount, paid, due_date, note")
      .eq("user_id", user.id)
      .order("due_date", { ascending: true, nullsFirst: false }),
    supabase.from("accounts").select("id, name, currency").eq("user_id", user.id).eq("archived", false).order("created_at"),
    supabase.from("user_settings").select("currency").eq("user_id", user.id).single(),
  ]);

  const currency = settings?.currency ?? DEFAULT_CURRENCY;
  const money = (n: number | string) => formatMoney(n, currency, locale);
  const monthFmt = new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" });
  const formatMonth = (d: string) => monthFmt.format(new Date(`${d.slice(0, 7)}-15T00:00:00Z`));
  const dateFmt = new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", timeZone: "UTC" });
  const formatDate = (d: string) => dateFmt.format(new Date(`${d}T00:00:00Z`));

  const accountSelect = (
    <select name="account_id" aria-label={c.account} defaultValue={accounts?.[0]?.id ?? ""}>
      {accounts?.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.currency})</option>)}
      <option value="">{c.dontRecord}</option>
    </select>
  );

  const open = (debts ?? []).filter((d) => debtRemaining(d) > 0);
  const iOwe = open.filter((d) => d.direction === "i_owe").reduce((s, d) => s + debtRemaining(d), 0);
  const owed = open.filter((d) => d.direction === "owed_to_me").reduce((s, d) => s + debtRemaining(d), 0);

  return (
    <>
      <div className="page-head">
        <h1>{c.title}</h1>
        <p>{c.subtitle}</p>
      </div>

      {/* ----------------------------- Daret ----------------------------- */}
      <section className="card">
        <div className="card-head">
          <h2><span className="chip-icon gold"><IconCircleUsers /></span>{c.daretTitle}</h2>
        </div>
        {darets?.length ? (
          <div className="item-list">
            {darets.map((d) => {
              const s = daretStatus(d, today);
              const status = s.finished
                ? c.finished
                : s.notStarted
                  ? fmt(c.notStarted, { month: formatMonth(d.start_month) })
                  : fmt(c.round, { current: s.round, total: d.members });
              return (
                <article className="item" key={d.id}>
                  <div className="item-head">
                    <div>
                      <strong dir="auto">{d.name}</strong>
                      <span className="muted">
                        {money(d.contribution)} × {d.members} · {fmt(c.pot, { amount: money(s.pot) })}
                      </span>
                    </div>
                    <form action={deleteDaret}>
                      <input type="hidden" name="id" value={d.id} />
                      <ConfirmButton className="icon-btn" label={c.deleteItem} message={fmt(t.confirm.daret, { name: d.name })}>
                        <IconTrash />
                      </ConfirmButton>
                    </form>
                  </div>
                  <div className="daret-track" aria-hidden="true">
                    {Array.from({ length: d.members }, (_, i) => (
                      <i
                        key={i}
                        className={[
                          i + 1 < s.round ? "done" : "",
                          i + 1 === s.round ? "now" : "",
                          i + 1 === d.my_turn ? "mine" : "",
                        ].join(" ")}
                      />
                    ))}
                  </div>
                  <div className="item-tags">
                    <span className="badge">{status}</span>
                    {d.received ? (
                      <span className="badge ok">{c.received}</span>
                    ) : s.myTurnNow ? (
                      <span className="badge gold">{c.myTurnNow}</span>
                    ) : (
                      <span className="badge">{fmt(c.myTurnOn, { month: formatMonth(s.payoutMonth) })}</span>
                    )}
                    {s.paidThisMonth && <span className="badge ok">{c.paidThisMonth}</span>}
                  </div>
                  {(s.mustPayThisMonth || (s.myTurnNow && !d.received)) && (
                    <div className="item-actions">
                      {s.mustPayThisMonth && (
                        <ActionForm action={payDaret} className="inline-form">
                          <input type="hidden" name="id" value={d.id} />
                          {accountSelect}
                          <button type="submit"><IconArrowUp /> {c.payContribution}</button>
                        </ActionForm>
                      )}
                      {s.myTurnNow && !d.received && (
                        <ActionForm action={receiveDaret} className="inline-form">
                          <input type="hidden" name="id" value={d.id} />
                          {accountSelect}
                          <button type="submit" className="income"><IconArrowDown /> {c.receivePot}</button>
                        </ActionForm>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        ) : (
          <div className="empty">
            <p><strong>{c.daretEmpty}</strong></p>
            <p>{c.daretEmptyHint}</p>
          </div>
        )}
        <details className="reveal" open={!darets?.length}>
          <summary><IconPlus /> {c.newDaret}</summary>
          <ActionForm action={createDaret}>
            <label>
              {c.daretName}
              <input name="name" required maxLength={80} dir="auto" placeholder={c.daretNamePlaceholder} />
            </label>
            <div className="row-2">
              <label>
                {c.contribution} ({currency})
                <input name="contribution" inputMode="decimal" required placeholder="500" />
              </label>
              <label>
                {c.members}
                <input name="members" type="number" min={2} max={100} required placeholder="10" />
              </label>
            </div>
            <div className="row-2">
              <label>
                {c.myTurn}
                <input name="my_turn" type="number" min={1} max={100} required placeholder="3" />
              </label>
              <label>
                {c.startMonth}
                <input name="start_month" type="month" required defaultValue={today.slice(0, 7)} />
              </label>
            </div>
            <button type="submit"><IconPlus /> {c.createDaret}</button>
          </ActionForm>
        </details>
      </section>

      {/* ----------------------------- Dettes ---------------------------- */}
      <section className="card">
        <div className="card-head">
          <h2><span className="chip-icon"><IconNotebook /></span>{c.debtsTitle}</h2>
        </div>
        <div className="debt-totals">
          <div className="debt-total owe"><span>{c.iOweTotal}</span><strong>{money(iOwe)}</strong></div>
          <div className="debt-total owed"><span>{c.owedTotal}</span><strong>{money(owed)}</strong></div>
        </div>

        {debts?.length ? (
          <div className="item-list">
            {debts.map((d) => {
              const remaining = debtRemaining(d);
              const overdue = remaining > 0 && d.due_date && d.due_date < today;
              return (
                <article className={`item ${remaining === 0 ? "item-done" : ""}`} key={d.id}>
                  <div className="item-head">
                    <div>
                      <strong dir="auto">{d.person}</strong>
                      <span className="muted">
                        {d.direction === "i_owe" ? c.iOwe : c.owedToMe} · {money(d.amount)}
                        {d.note && <> · <span dir="auto">{d.note}</span></>}
                      </span>
                    </div>
                    <form action={deleteDebt}>
                      <input type="hidden" name="id" value={d.id} />
                      <ConfirmButton className="icon-btn" label={c.deleteItem} message={fmt(t.confirm.debt, { name: d.person })}>
                        <IconTrash />
                      </ConfirmButton>
                    </form>
                  </div>
                  <div className="progress" aria-hidden="true">
                    <i style={{ width: `${Math.round((Number(d.paid) / Number(d.amount)) * 100)}%` }} />
                  </div>
                  <div className="item-tags">
                    {remaining === 0 ? (
                      <span className="badge ok">{c.settled}</span>
                    ) : (
                      <span className={`badge ${d.direction === "i_owe" ? "expense" : "ok"}`}>
                        {fmt(c.remaining, { amount: money(remaining) })}
                      </span>
                    )}
                    {overdue && <span className="badge expense">{c.overdue}</span>}
                    {remaining > 0 && d.due_date && !overdue && (
                      <span className="badge">{fmt(c.dueOn, { date: formatDate(d.due_date) })}</span>
                    )}
                  </div>
                  {remaining > 0 && (
                    <details className="reveal">
                      <summary><IconPlus /> {c.repay}</summary>
                      <ActionForm action={repayDebt}>
                        <input type="hidden" name="id" value={d.id} />
                        <div className="row-2">
                          <label>
                            {c.repayAmount}
                            <input name="amount" inputMode="decimal" required defaultValue={String(remaining).replace(".", ",")} />
                          </label>
                          <label>
                            {c.recordIn}
                            {accountSelect}
                          </label>
                        </div>
                        <button type="submit">{t.common.save}</button>
                      </ActionForm>
                    </details>
                  )}
                </article>
              );
            })}
          </div>
        ) : (
          <div className="empty">
            <p><strong>{c.debtsEmpty}</strong></p>
            <p>{c.debtsEmptyHint}</p>
          </div>
        )}

        <details className="reveal" open={!debts?.length}>
          <summary><IconPlus /> {c.newDebt}</summary>
          <ActionForm action={createDebt}>
            <div className="segmented" role="radiogroup" aria-label={c.direction}>
              <input type="radio" id="dir-owe" name="direction" value="i_owe" defaultChecked />
              <label htmlFor="dir-owe" className="seg-expense">{c.iOwe}</label>
              <input type="radio" id="dir-owed" name="direction" value="owed_to_me" />
              <label htmlFor="dir-owed" className="seg-income">{c.owedToMe}</label>
            </div>
            <div className="row-2">
              <label>
                {c.person}
                <input name="person" required maxLength={80} dir="auto" placeholder={c.personPlaceholder} />
              </label>
              <label>
                {c.amount} ({currency})
                <input name="amount" inputMode="decimal" required placeholder="0,00" />
              </label>
            </div>
            <div className="row-2">
              <label>
                {c.dueDate}
                <input name="due_date" type="date" />
              </label>
              <label>
                {c.note}
                <input name="note" maxLength={200} dir="auto" />
              </label>
            </div>
            <button type="submit"><IconPlus /> {c.createDebt}</button>
          </ActionForm>
        </details>
      </section>
    </>
  );
}
