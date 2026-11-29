import { createAccount } from "@/app/(app)/dashboard/actions";
import { CURRENCIES } from "@/lib/format";
import type { Dict } from "@/lib/i18n/dict";
import { ACCOUNT_TYPES } from "@/lib/schemas";
import { ActionForm, FieldError } from "./action-form";
import { IconPlus } from "./icons";

/**
 * Formulaire « Ajouter un compte » (accueil et page Mes comptes). Bouton plein
 * seulement quand c'est l'action principale de l'écran (`primary`).
 */
export function AccountCreateForm({
  t,
  defaultCurrency,
  open,
  primary = false,
}: {
  t: Dict;
  defaultCurrency: string;
  open: boolean;
  primary?: boolean;
}) {
  return (
    <details className="reveal" open={open}>
      <summary><IconPlus /> {t.dashboard.addAccount}</summary>
      <ActionForm action={createAccount}>
        <label>
          {t.dashboard.name}
          <input name="name" required maxLength={80} dir="auto" placeholder={t.dashboard.namePlaceholder} /><FieldError name="name" />
        </label>
        <div className="row-2">
          <label>
            {t.dashboard.type}
            <select name="type" defaultValue="checking">
              {ACCOUNT_TYPES.map((v) => <option key={v} value={v}>{t.accountTypes[v]}</option>)}
            </select>
          </label>
          <label>
            {t.dashboard.currency}
            <select name="currency" defaultValue={defaultCurrency}>
              {CURRENCIES.map((c) => <option key={c}>{c}</option>)}
            </select>
          </label>
        </div>
        <label>
          {t.dashboard.openingBalance}
          <input name="opening_balance" inputMode="decimal" defaultValue="0" /><FieldError name="opening_balance" />
        </label>
        <button type="submit" className={primary ? "" : "secondary"}><IconPlus /> {t.dashboard.createAccount}</button>
      </ActionForm>
    </details>
  );
}
