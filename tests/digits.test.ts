// Charte v1.1, étape 2 : chiffres saisis au clavier arabe, erreurs reliées au champ.
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { cleanAmountInput, toLatinDigits } from "../src/lib/digits";
import { invalid } from "../src/lib/form-errors";
import { DICTS } from "../src/lib/i18n/dict";
import { accountCreateSchema, debtRepaySchema, goalEditSchema, transactionSchema } from "../src/lib/schemas";

const e = DICTS.ar.errors;
const UUID = "11111111-1111-4111-8111-111111111111";

describe("chiffres arabes → latins", () => {
  it("convertit ٠–٩ et ۰–۹, garde le reste", () => {
    expect(toLatinDigits("٠١٢٣٤٥٦٧٨٩")).toBe("0123456789");
    expect(toLatinDigits("۱۲۰")).toBe("120");
    expect(toLatinDigits("abc 12")).toBe("abc 12");
  });
  it("séparateurs arabes : ٫ décimal, ٬ milliers, signe moins", () => {
    expect(cleanAmountInput("١٬٢٠٠٫٥٠")).toBe("1200.50");
    expect(cleanAmountInput("1 200,50")).toBe("1200.50");
    expect(cleanAmountInput("−٣٠")).toBe("-30");
    expect(cleanAmountInput(42)).toBe(42);
  });
  it("les schémas acceptent un montant en chiffres arabes", () => {
    const tx = transactionSchema(e).safeParse({ account_id: UUID, kind: "expense", amount: "١٢٠٫٥", occurred_on: "2026-11-29" });
    expect(tx.success && tx.data.amount).toBe(120.5);
    const acc = accountCreateSchema(e).safeParse({ name: "نقد", type: "cash", currency: "MAD", opening_balance: "−٥٠" });
    expect(acc.success && acc.data.opening_balance).toBe(-50);
    const repay = debtRepaySchema(e).safeParse({ id: UUID, amount: "٢٠٠" });
    expect(repay.success && repay.data.amount).toBe(200);
  });
});

describe("erreur reliée au champ", () => {
  it("renvoie le message et le nom du champ", () => {
    const r = transactionSchema(e).safeParse({ account_id: UUID, kind: "expense", amount: "٠", occurred_on: "2026-11-29" });
    expect(r.success).toBe(false);
    if (!r.success) expect(invalid(r.error)).toEqual({ error: e.amountPositive, field: "amount" });
  });
  it("règle croisée : épargne > cible → champ saved_amount", () => {
    const r = goalEditSchema(e).safeParse({ id: UUID, name: "عيد", target_amount: "١٠٠", saved_amount: "٢٠٠" });
    expect(r.success).toBe(false);
    if (!r.success) expect(invalid(r.error)).toEqual({ error: e.goalSavedAboveTarget, field: "saved_amount" });
  });
  it("sans chemin : pas de champ", () => {
    const r = z.object({ a: z.string() }).refine(() => false, { message: "x" }).safeParse({ a: "1" });
    if (!r.success) expect(invalid(r.error)).toEqual({ error: "x", field: undefined });
  });
});
