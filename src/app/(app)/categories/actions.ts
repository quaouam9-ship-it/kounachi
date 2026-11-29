"use server";

import { revalidatePath } from "next/cache";
import type { ActionState } from "@/components/action-form";
import { requireUser } from "@/lib/auth";
import { originalName } from "@/lib/categories";
import type { Dict } from "@/lib/i18n/dict";
import { getDict } from "@/lib/i18n/server";
import { categoryBudgetSchema, categoryCreateSchema, categoryRenameSchema, categoryVisibilitySchema } from "@/lib/schemas";
import { invalid } from "@/lib/form-errors";

// Règles communes : utilisateur pris dans la session (jamais dans le formulaire),
// validation Zod (fr / ar), RLS + double authentification imposées par la base,
// filtre user_id. Droits par colonne (lot A) : seuls le nom et l'état « masquée »
// sont modifiables ; la clé et le type ne le sont jamais. Rien n'est supprimé :
// les opérations gardent leur catégorie.

function refresh() {
  revalidatePath("/categories");
  revalidatePath("/add");
  revalidatePath("/dashboard");
}

function writeError(error: { code?: string } | null, e: Dict["errors"]) {
  return error?.code === "23505" ? e.categoryDuplicate : e.saveFailed;
}

export async function createCategory(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { supabase, user } = await requireUser();
  const t = await getDict();
  const parsed = categoryCreateSchema(t.errors).safeParse({ name: formData.get("name"), kind: formData.get("kind") });
  if (!parsed.success) return invalid(parsed.error);

  const { error } = await supabase.from("categories").insert({ ...parsed.data, user_id: user.id });
  if (error) return { error: writeError(error, t.errors), field: "name" };
  refresh();
  return { notice: t.categoriesPage.created };
}

export async function renameCategory(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { supabase, user } = await requireUser();
  const t = await getDict();
  const parsed = categoryRenameSchema(t.errors).safeParse({ id: formData.get("id"), name: formData.get("name") });
  if (!parsed.success) return invalid(parsed.error);

  // Nom affiché (éventuellement traduit) renvoyé tel quel : rien à changer.
  // Évite qu'enregistrer sans modifier ne remplace un nom par défaut par sa traduction.
  if (parsed.data.name === String(formData.get("shown_label") ?? "").trim()) {
    return { notice: t.categoriesPage.saved };
  }

  const { data, error } = await supabase
    .from("categories")
    .update({ name: parsed.data.name })
    .eq("id", parsed.data.id)
    .eq("user_id", user.id)
    .select("id");
  if (error) return { error: writeError(error, t.errors), field: "name" };
  if (!data?.length) return { error: t.errors.categoryNotFound };
  refresh();
  return { notice: t.categoriesPage.saved };
}

export async function setCategoryHidden(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { supabase, user } = await requireUser();
  const t = await getDict();
  const parsed = categoryVisibilitySchema(t.errors).safeParse({ id: formData.get("id"), hidden: formData.get("hidden") });
  if (!parsed.success) return invalid(parsed.error);

  const { data, error } = await supabase
    .from("categories")
    .update({ hidden: parsed.data.hidden })
    .eq("id", parsed.data.id)
    .eq("user_id", user.id)
    .select("id");
  if (error) return { error: t.errors.saveFailed };
  if (!data?.length) return { error: t.errors.categoryNotFound };
  refresh();
  return { notice: parsed.data.hidden ? t.categoriesPage.hidden : t.categoriesPage.shown };
}

/** Rend son nom d'origine (donc sa traduction) à une catégorie par défaut renommée. */
export async function restoreCategoryName(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { supabase, user } = await requireUser();
  const t = await getDict();
  const parsed = categoryVisibilitySchema(t.errors).pick({ id: true }).safeParse({ id: formData.get("id") });
  if (!parsed.success) return { error: t.errors.categoryNotFound };

  const { data: category } = await supabase
    .from("categories")
    .select("id, key")
    .eq("id", parsed.data.id)
    .eq("user_id", user.id)
    .maybeSingle();
  const name = category?.key ? originalName(category.key) : null;
  if (!category || !name) return { error: t.errors.categoryNotFound };

  const { error } = await supabase.from("categories").update({ name }).eq("id", category.id).eq("user_id", user.id);
  if (error) return { error: writeError(error, t.errors) };
  refresh();
  return { notice: t.categoriesPage.restored };
}

// ---------------------------------------------------------------------------
// Plafonds mensuels (lot H) : un par catégorie de dépense, mis à jour en place.
// ---------------------------------------------------------------------------
export async function setCategoryBudget(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { supabase, user } = await requireUser();
  const t = await getDict();
  const parsed = categoryBudgetSchema(t.errors).safeParse({
    category_id: formData.get("category_id"),
    monthly_limit: formData.get("monthly_limit"),
  });
  if (!parsed.success) return invalid(parsed.error);
  const { category_id, monthly_limit } = parsed.data;

  const { data: updated, error: updateError } = await supabase
    .from("category_budgets")
    .update({ monthly_limit })
    .eq("user_id", user.id)
    .eq("category_id", category_id)
    .select("id");
  if (updateError) return { error: t.errors.saveFailed, field: "monthly_limit" };
  if (!updated?.length) {
    const { error } = await supabase.from("category_budgets").insert({ user_id: user.id, category_id, monthly_limit });
    if (error) {
      return {
        error: error.message.includes("budget_category_kind") ? t.errors.budgetCategoryKind : t.errors.saveFailed,
        field: "monthly_limit",
      };
    }
  }
  refresh();
  return { notice: t.budgets.saved };
}

export async function removeCategoryBudget(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { supabase, user } = await requireUser();
  const t = await getDict();
  const id = categoryVisibilitySchema(t.errors).pick({ id: true }).safeParse({ id: formData.get("category_id") });
  if (!id.success) return { error: t.errors.categoryNotFound };
  const { error } = await supabase.from("category_budgets").delete().eq("user_id", user.id).eq("category_id", id.data.id);
  if (error) return { error: t.errors.saveFailed };
  refresh();
  return { notice: t.budgets.removed };
}
