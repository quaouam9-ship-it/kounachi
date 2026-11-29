// Validation des formulaires de comptes et de catégories (messages en français et en arabe).
import { describe, expect, it } from "vitest";
import { isRenamedDefault, originalName } from "../src/lib/categories";
import { DICTS, categoryName } from "../src/lib/i18n/dict";
import {
  accountCreateSchema,
  accountEditSchema,
  categoryCreateSchema,
  categoryRenameSchema,
  categoryVisibilitySchema,
} from "../src/lib/schemas";

describe.each(["fr", "ar"] as const)("catégories (%s)", (lang) => {
  const e = DICTS[lang].errors;
  const msg = (r: { success: boolean; error?: { issues: { message: string }[] } }) =>
    r.success ? null : r.error!.issues[0].message;

  it("création : nom nettoyé, type obligatoire", () => {
    const ok = categoryCreateSchema(e).safeParse({ name: "  Cadeaux  ", kind: "expense" });
    expect(ok.success && ok.data.name).toBe("Cadeaux");
    expect(msg(categoryCreateSchema(e).safeParse({ name: "   ", kind: "expense" }))).toBe(e.categoryNameRequired);
    expect(msg(categoryCreateSchema(e).safeParse({ name: "x".repeat(61), kind: "expense" }))).toBe(e.categoryNameTooLong);
    expect(msg(categoryCreateSchema(e).safeParse({ name: "Cadeaux", kind: "transfer" }))).toBe(e.invalidCategoryKind);
  });
  it("renommage et masquage : identifiant valide", () => {
    expect(msg(categoryRenameSchema(e).safeParse({ id: "pas-un-id", name: "Cadeaux" }))).toBe(e.categoryNotFound);
    const v = categoryVisibilitySchema(e).safeParse({ id: ID, hidden: "true" });
    expect(v.success && v.data.hidden).toBe(true);
    expect(categoryVisibilitySchema(e).safeParse({ id: ID, hidden: "peut-être" }).success).toBe(false);
  });
});

describe("noms des catégories par défaut", () => {
  it("renommée ou non, et nom d'origine", () => {
    expect(isRenamedDefault({ key: "groceries", name: "Courses & hanout" })).toBe(false);
    expect(isRenamedDefault({ key: "groceries", name: "Alimentation" })).toBe(false); // ancien jeu
    expect(isRenamedDefault({ key: "groceries", name: "Mes courses" })).toBe(true);
    expect(isRenamedDefault({ key: null, name: "Cadeaux" })).toBe(false);
    expect(originalName("groceries")).toBe("Courses & hanout");
  });
  it("traduction : seulement les catégories par défaut non renommées", () => {
    const ar = DICTS.ar;
    expect(categoryName(ar, "Courses & hanout", "groceries")).toBe("التقضية والحانوت");
    expect(categoryName(ar, "Mes courses", "groceries")).toBe("Mes courses");
    expect(categoryName(ar, "Courses & hanout", null)).toBe("Courses & hanout");
  });
});

const ID = "6f1c2f7e-2b1a-4c3d-9e8f-0a1b2c3d4e5f";
const valid = { id: ID, name: "Banque", type: "checking", opening_balance: "1 200,50" };

describe.each(["fr", "ar"] as const)("comptes (%s)", (lang) => {
  const e = DICTS[lang].errors;
  const edit = accountEditSchema(e);
  const firstError = (input: unknown) => {
    const r = edit.safeParse(input);
    return r.success ? null : r.error.issues[0].message;
  };

  it("accepte un compte valide et lit « 1 200,50 »", () => {
    const r = edit.safeParse(valid);
    expect(r.success && r.data.opening_balance).toBe(1200.5);
  });
  it("accepte un solde négatif (carte de crédit) et un solde vide (0)", () => {
    expect(edit.safeParse({ ...valid, opening_balance: "-350" }).success).toBe(true);
    const empty = edit.safeParse({ ...valid, opening_balance: "" });
    expect(empty.success && empty.data.opening_balance).toBe(0);
  });
  it("nom vide ou trop long", () => {
    expect(firstError({ ...valid, name: "   " })).toBe(e.nameRequired);
    expect(firstError({ ...valid, name: "x".repeat(81) })).toBe(e.nameTooLong);
  });
  it("type inconnu", () => {
    expect(firstError({ ...valid, type: "bitcoin" })).toBe(e.invalidAccountType);
  });
  it("montant mal formé", () => {
    expect(firstError({ ...valid, opening_balance: "douze" })).toBe(e.invalidOpening);
  });
  it("devise hors liste (si envoyée)", () => {
    expect(firstError({ ...valid, currency: "BTC" })).toBe(e.currencyUnsupported);
    expect(edit.safeParse({ ...valid, currency: undefined }).success).toBe(true);
  });
  it("identifiant invalide", () => {
    expect(firstError({ ...valid, id: "pas-un-id" })).toBe(e.accountNotFound);
  });
  it("création : devise obligatoire", () => {
    const r = accountCreateSchema(e).safeParse({ name: "Espèces", type: "cash", opening_balance: "0" });
    expect(r.success).toBe(false);
  });
  it("les messages sont bien dans la langue choisie", () => {
    expect(e.nameRequired).toBe(lang === "fr" ? "Donnez un nom au compte." : "أدخل اسماً للحساب.");
  });
});
