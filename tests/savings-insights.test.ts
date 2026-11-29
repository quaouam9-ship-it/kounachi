// Lot H : épargne (pourcentage, suggestion), pilotage des dépenses (plafonds,
// récurrences, reste par jour), schémas fr / ar. Les écritures réelles sont
// testées de bout en bout dans isolation.test.ts.
import { describe, expect, it } from "vitest";
import { invalid } from "../src/lib/form-errors";
import { DICTS } from "../src/lib/i18n/dict";
import { goalPercent, savingsSuggestion } from "../src/lib/savings";
import { autoSavePct, categoryBudgetSchema, goalMoveSchema } from "../src/lib/schemas";
import {
  categoryStatus,
  detectRecurring,
  monthComparison,
  perDayAfterRecurring,
  unpaidRecurring,
  type PastExpense,
} from "../src/lib/spending-insights";

const UUID = "11111111-1111-4111-8111-111111111111";

describe("épargne par objectifs", () => {
  it("pourcentage atteint, borné à 0–100", () => {
    expect(goalPercent({ target_amount: 4000, saved_amount: 1000 })).toBe(25);
    expect(goalPercent({ target_amount: 4000, saved_amount: 5000 })).toBe(100);
    expect(goalPercent({ target_amount: 0, saved_amount: 10 })).toBe(0);
  });

  it("suggestion : % des revenus du mois, moins déjà versé, sans dépasser le manque", () => {
    const g = { auto_save_pct: 10, target_amount: 4000, saved_amount: 1000, status: "active" as const };
    expect(savingsSuggestion(g, 8000)).toBe(800);
    expect(savingsSuggestion(g, 8000, 300)).toBe(500);
    expect(savingsSuggestion(g, 8000, 900)).toBe(0);
    expect(savingsSuggestion({ ...g, saved_amount: 3700 }, 8000)).toBe(300);
    expect(savingsSuggestion({ ...g, auto_save_pct: null }, 8000)).toBe(0);
    expect(savingsSuggestion({ ...g, status: "archived" }, 8000)).toBe(0);
  });

  it.each(["fr", "ar"] as const)("schémas (%s) : % d'épargne 0–50, chiffres arabes acceptés", (lang) => {
    const e = DICTS[lang].errors;
    expect(autoSavePct(e).parse("١٥")).toBe(15);
    expect(autoSavePct(e).parse("10 %")).toBe(10);
    expect(autoSavePct(e).parse("")).toBeNull();
    const r = autoSavePct(e).safeParse("60");
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0].message).toBe(e.invalidPct);
    const move = goalMoveSchema(e).safeParse({ goal_id: UUID, amount: "٥٠٠", account_id: "" });
    expect(move.success && move.data).toEqual({ goal_id: UUID, amount: 500, account_id: undefined });
    const cap = categoryBudgetSchema(e).safeParse({ category_id: UUID, monthly_limit: "0" });
    if (!cap.success) expect(invalid(cap.error)).toEqual({ error: e.amountPositive, field: "monthly_limit" });
  });
});

describe("plafonds et comparaison", () => {
  it("niveau : ok, bientôt atteint (≥ 80 %), dépassé", () => {
    expect(categoryStatus(400, 1000)).toEqual({ pct: 40, remaining: 600, level: "ok", gauge: 40 });
    expect(categoryStatus(850, 1000).level).toBe("near");
    expect(categoryStatus(1250, 1000)).toEqual({ pct: 125, remaining: -250, level: "over", gauge: 100 });
  });
  it("évolution sur un mois", () => {
    expect(monthComparison(1200, 1000)).toEqual({ pct: 20, delta: 200, direction: "up" });
    expect(monthComparison(800, 1000)).toEqual({ pct: -20, delta: -200, direction: "down" });
    expect(monthComparison(500, 0)).toBeNull();
  });
});

describe("dépenses récurrentes et reste par jour", () => {
  const today = "2026-11-20";
  const exp = (occurred_on: string, amount: number, description: string, extra: Partial<PastExpense> = {}): PastExpense => ({
    amount, occurred_on, description, category_id: "cat-bills", ...extra,
  });
  const history: PastExpense[] = [
    // Loyer : chaque mois, montant stable, pas encore payé en novembre.
    exp("2026-08-03", 3000, "Loyer"), exp("2026-09-03", 3000, "Loyer"), exp("2026-10-04", 3000, "Loyer"),
    // Internet : payé ce mois-ci déjà.
    exp("2026-08-15", 249, "Facture INWI 08/26"), exp("2026-09-15", 249, "Facture INWI 09/26"),
    exp("2026-10-15", 249, "Facture INWI 10/26"), exp("2026-11-15", 249, "Facture INWI 11/26"),
    // Courses : montants trop variables → pas une charge fixe.
    exp("2026-08-10", 300, "Courses"), exp("2026-09-11", 900, "Courses"), exp("2026-10-12", 150, "Courses"),
    // Une seule fois : pas récurrent.
    exp("2026-10-20", 1200, "Frigo"),
    // Transferts et remboursements : jamais des charges de consommation.
    exp("2026-08-01", 500, "Retrait GAB", { transfer_id: "t1" }), exp("2026-09-01", 500, "Retrait GAB", { transfer_id: "t2" }),
    exp("2026-08-05", 400, "Crédit voiture", { debt_id: "d1" }), exp("2026-09-05", 400, "Crédit voiture", { debt_id: "d1" }),
  ];

  it("détecte le loyer (à payer) et la facture internet (déjà payée)", () => {
    const rec = detectRecurring(history, today);
    expect(rec.map((r) => [r.label, r.expected, r.paidThisMonth])).toEqual([
      ["Loyer", 3000, false],
      ["Facture INWI 10/26", 249, true],
    ]);
    expect(unpaidRecurring(rec)).toEqual({ count: 1, total: 3000 });
  });

  it("reste par jour une fois les charges restantes payées, jamais négatif", () => {
    expect(perDayAfterRecurring(5100, 3000, 10)).toBe(210);
    expect(perDayAfterRecurring(2000, 3000, 10)).toBe(0);
    expect(perDayAfterRecurring(2000, 0, 0)).toBe(0);
  });
});
