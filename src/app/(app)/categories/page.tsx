import { ActionForm, FieldError } from "@/components/action-form";
import { AmountInput } from "@/components/amount-input";
import { IconArrowDown, IconArrowUp, IconEdit, IconPlus, IconRestore } from "@/components/icons";
import { requireUser } from "@/lib/auth";
import { isRenamedDefault } from "@/lib/categories";
import { categoryName, fmt, type Dict } from "@/lib/i18n/dict";
import { getDict } from "@/lib/i18n/server";
import { createCategory, removeCategoryBudget, renameCategory, restoreCategoryName, setCategoryBudget, setCategoryHidden } from "./actions";

type Category = { id: string; name: string; kind: "income" | "expense"; key: string | null; hidden: boolean };

const amountInput = (n: number | string) => Number(n).toFixed(2).replace(".", ",");

function CategoryRow({ c, t, uses, limit }: { c: Category; t: Dict; uses: number; limit?: number }) {
  const label = categoryName(t, c.name, c.key);
  return (
    <article className={`item category-item ${c.hidden ? "item-archived" : ""}`}>
      <div className="category-line">
        <div className="category-info">
          <strong dir="auto">{label}</strong>
          <span className="muted">
            {fmt(t.categoriesPage.uses, { count: uses })}
            {c.key && <> · <span className="badge">{t.categoriesPage.defaultBadge}</span></>}
            {c.hidden && <> · <span className="badge">{t.categoriesPage.hiddenPill}</span></>}
          </span>
        </div>
        <ActionForm action={setCategoryHidden} className="inline-actions">
          <input type="hidden" name="id" value={c.id} />
          <input type="hidden" name="hidden" value={c.hidden ? "false" : "true"} />
          <button type="submit" className="secondary">{c.hidden ? t.categoriesPage.show : t.categoriesPage.hide}</button>
        </ActionForm>
      </div>
      <div className="category-actions">
        <details className="reveal category-rename">
          <summary><IconEdit /> {t.categoriesPage.rename}</summary>
          <ActionForm action={renameCategory}>
            <input type="hidden" name="id" value={c.id} />
            <input type="hidden" name="shown_label" value={label} />
            <label>
              {t.goals.name}
              <input name="name" required maxLength={60} dir="auto" defaultValue={label} /><FieldError name="name" />
            </label>
            <button type="submit" className="secondary">{t.common.save}</button>
          </ActionForm>
        </details>
        {c.kind === "expense" && (
          <details className="reveal category-budget">
            <summary>{limit ? `${t.budgets.limitLabel} · ${amountInput(limit)}` : t.budgets.limitLabel}</summary>
            <ActionForm action={setCategoryBudget} className="inline-form">
              <input type="hidden" name="category_id" value={c.id} />
              <AmountInput name="monthly_limit" required defaultValue={limit ? amountInput(limit) : undefined}
                placeholder="1 500" aria-label={t.budgets.limitLabel} />
              <FieldError name="monthly_limit" />
              <button type="submit" className="secondary">{t.budgets.set}</button>
            </ActionForm>
            {limit ? (
              <ActionForm action={removeCategoryBudget} className="inline-actions">
                <input type="hidden" name="category_id" value={c.id} />
                <button type="submit" className="ghost">{t.budgets.remove}</button>
              </ActionForm>
            ) : null}
          </details>
        )}
        {isRenamedDefault(c) && (
          <ActionForm action={restoreCategoryName} className="inline-actions">
            <input type="hidden" name="id" value={c.id} />
            <button type="submit" className="ghost"><IconRestore /> {t.categoriesPage.restore}</button>
          </ActionForm>
        )}
      </div>
    </article>
  );
}

export default async function CategoriesPage() {
  const { supabase, user } = await requireUser();
  const t = await getDict();

  const [{ data: categories }, { data: transactions }, { data: budgets }] = await Promise.all([
    supabase.from("categories").select("id, name, kind, key, hidden").eq("user_id", user.id),
    supabase.from("transactions").select("category_id").eq("user_id", user.id).not("category_id", "is", null),
    supabase.from("category_budgets").select("category_id, monthly_limit").eq("user_id", user.id),
  ]);
  const limits = new Map((budgets ?? []).map((b) => [b.category_id as string, Number(b.monthly_limit)]));

  const uses = new Map<string, number>();
  for (const tx of transactions ?? []) uses.set(tx.category_id!, (uses.get(tx.category_id!) ?? 0) + 1);

  // Visibles d'abord (les plus utilisées en premier), masquées en bas.
  const sort = (list: Category[]) =>
    [...list].sort(
      (a, b) =>
        Number(a.hidden) - Number(b.hidden) ||
        (uses.get(b.id) ?? 0) - (uses.get(a.id) ?? 0) ||
        categoryName(t, a.name, a.key).localeCompare(categoryName(t, b.name, b.key)),
    );
  const all = (categories ?? []) as Category[];

  const lists = [
    { kind: "expense" as const, title: t.categoriesPage.expenses, Icon: IconArrowUp, tone: "expense" },
    { kind: "income" as const, title: t.categoriesPage.incomes, Icon: IconArrowDown, tone: "income" },
  ];

  return (
    <>
      <div className="page-head">
        <h1>{t.categoriesPage.title}</h1>
        <p>{t.categoriesPage.subtitle}</p>
      </div>
      <div className="grid">
        {lists.map(({ kind, title, Icon, tone }) => {
          const items = sort(all.filter((c) => c.kind === kind));
          return (
            <section className="card" key={kind}>
              <div className="card-head">
                <h2><span className={`chip-icon ${tone}`}><Icon /></span>{title}</h2>
                <span className="badge">{items.filter((c) => !c.hidden).length}</span>
              </div>
              <div className="item-list">
                {items.map((c) => (
                  <CategoryRow key={c.id} c={c} t={t} uses={uses.get(c.id) ?? 0} limit={limits.get(c.id)} />
                ))}
              </div>
              <details className="reveal">
                <summary><IconPlus /> {t.categoriesPage.newCategory}</summary>
                <ActionForm action={createCategory}>
                  <input type="hidden" name="kind" value={kind} />
                  <label>
                    {t.goals.name}
                    <input name="name" required maxLength={60} dir="auto" placeholder={t.categoriesPage.namePlaceholder} /><FieldError name="name" />
                  </label>
                  <button type="submit"><IconPlus /> {t.categoriesPage.create}</button>
                </ActionForm>
              </details>
            </section>
          );
        })}
      </div>
    </>
  );
}
