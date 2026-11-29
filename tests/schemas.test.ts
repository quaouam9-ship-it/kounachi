// Validation des formulaires de comptes (messages en français et en arabe).
import { describe, expect, it } from "vitest";
import { DICTS } from "../src/lib/i18n/dict";
import { accountCreateSchema, accountEditSchema } from "../src/lib/schemas";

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
