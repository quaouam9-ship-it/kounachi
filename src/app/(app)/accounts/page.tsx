import { AccountCreateForm } from "@/components/account-create-form";
import { AccountIcon } from "@/components/account-style";
import { ActionForm, FieldError } from "@/components/action-form";
import { ConfirmButton } from "@/components/confirm-button";
import { Money } from "@/components/money";
import { IconArchive, IconEdit, IconRestore, IconWallet } from "@/components/icons";
import { requireUser } from "@/lib/auth";
import { accountBalances } from "@/lib/balances";
import { CURRENCIES, DEFAULT_CURRENCY, formatMoney } from "@/lib/format";
import { fmt, intlLocale, type Dict } from "@/lib/i18n/dict";
import { getDict, getLang } from "@/lib/i18n/server";
import { ACCOUNT_TYPES } from "@/lib/schemas";
import { setAccountArchived, updateAccount } from "./actions";

type Account = { id: string; name: string; type: string; currency: string; opening_balance: number | string; archived: boolean };

/** Formulaire de modification d'un compte (replié sous la ligne). */
function EditAccount({ a, t, txCount }: { a: Account; t: Dict; txCount: number }) {
  const locked = txCount > 0;
  return (
    <details className="reveal account-edit">
      <summary><IconEdit /> {t.accounts.edit}</summary>
      <ActionForm action={updateAccount}>
        <input type="hidden" name="id" value={a.id} />
        <label>
          {t.dashboard.name}
          <input name="name" required maxLength={80} dir="auto" defaultValue={a.name} /><FieldError name="name" />
        </label>
        <div className="row-2">
          <label>
            {t.dashboard.type}
            <select name="type" defaultValue={a.type}>
              {ACCOUNT_TYPES.map((v) => <option key={v} value={v}>{t.accountTypes[v]}</option>)}
            </select>
          </label>
          <label>
            {t.dashboard.currency}
            {/* Devise figée dès qu'il y a des opérations : champ désactivé, donc non envoyé. */}
            <select name="currency" defaultValue={a.currency} disabled={locked} aria-describedby={locked ? `currency-locked-${a.id}` : undefined}>
              {CURRENCIES.map((c) => <option key={c}>{c}</option>)}
            </select>
          </label>
        </div>
        {locked && <p id={`currency-locked-${a.id}`} className="disabled-reason">{t.accounts.currencyLocked}</p>}
        <label>
          {t.dashboard.openingBalance}
          <input
            name="opening_balance"
            inputMode="decimal"
            defaultValue={Number(a.opening_balance).toFixed(2).replace(".", ",")}
          /><FieldError name="opening_balance" />
        </label>
        <button type="submit" className="secondary">{t.common.save}</button>
      </ActionForm>
    </details>
  );
}

export default async function AccountsPage() {
  const { supabase, user } = await requireUser();
  const [lang, t] = await Promise.all([getLang(), getDict()]);
  const locale = intlLocale(lang);

  const [{ data: accounts }, { data: transactions }, { data: settings }] = await Promise.all([
    supabase
      .from("accounts")
      .select("id, name, type, currency, opening_balance, archived")
      .eq("user_id", user.id)
      .order("created_at"),
    supabase.from("transactions").select("account_id, kind, amount").eq("user_id", user.id),
    supabase.from("user_settings").select("currency").eq("user_id", user.id).single(),
  ]);

  const all = (accounts ?? []) as Account[];
  const balances = accountBalances(all, transactions ?? []);
  const txCount = new Map<string, number>();
  for (const tx of transactions ?? []) txCount.set(tx.account_id, (txCount.get(tx.account_id) ?? 0) + 1);
  const active = all.filter((a) => !a.archived);
  const archived = all.filter((a) => a.archived);

  const row = (a: Account) => {
    const balance = balances.get(a.id) ?? 0;
    const count = txCount.get(a.id) ?? 0;
    return (
      <article className={`item account-item ${a.archived ? "item-archived" : ""}`} key={a.id}>
        <div className="account">
          <AccountIcon type={a.type} />
          <div className="account-info">
            <strong dir="auto">{a.name}</strong>
            {a.archived && <span className="badge" style={{ justifySelf: "start" }}>{t.accounts.archivedPill}</span>}
            <span>{t.accountTypes[a.type] ?? a.type} · {a.currency} · {fmt(t.accounts.operations, { count })}</span>
          </div>
          <span className={`account-balance ${balance < 0 ? "neg" : ""}`}><Money value={balance} currency={a.currency} locale={locale} /></span>
        </div>
        <div className="account-actions">
          <EditAccount a={a} t={t} txCount={count} />
          <ActionForm action={setAccountArchived} className="inline-actions">
            <input type="hidden" name="id" value={a.id} />
            {a.archived ? (
              <>
                <input type="hidden" name="archived" value="false" />
                <button type="submit" className="secondary"><IconRestore /> {t.accounts.unarchive}</button>
              </>
            ) : (
              <>
                <input type="hidden" name="archived" value="true" />
                <ConfirmButton
                  variant="archive"
                  className="secondary"
                  message={
                    balance !== 0
                      ? fmt(t.accounts.confirmArchive, { name: a.name, amount: formatMoney(balance, a.currency, locale) })
                      : fmt(t.accounts.confirmArchiveZero, { name: a.name })
                  }
                >
                  <IconArchive /> {t.accounts.archive}
                </ConfirmButton>
              </>
            )}
          </ActionForm>
        </div>
      </article>
    );
  };

  return (
    <>
      <div className="page-head">
        <h1>{t.accounts.title}</h1>
        <p>{t.accounts.subtitle}</p>
      </div>

      <section className="card">
        <div className="card-head">
          <h2><span className="chip-icon"><IconWallet /></span>{t.dashboard.myAccounts}</h2>
          <span className="badge">{active.length}</span>
        </div>
        {active.length ? (
          <div className="item-list">{active.map(row)}</div>
        ) : (
          <div className="empty">
            <p><strong>{t.dashboard.noAccount}</strong></p>
            <p>{t.dashboard.addFirst}</p>
          </div>
        )}
        <AccountCreateForm t={t} defaultCurrency={settings?.currency ?? DEFAULT_CURRENCY} open={!all.length} primary />
      </section>

      {archived.length > 0 && (
        <details className="card archived-section">
          <summary>
            <span className="chip-icon"><IconArchive /></span>
            {fmt(t.accounts.archivedSection, { count: archived.length })}
          </summary>
          <div className="item-list" style={{ marginTop: 14 }}>{archived.map(row)}</div>
        </details>
      )}
    </>
  );
}
