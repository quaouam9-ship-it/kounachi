// Lot I : prêts empruntés / accordés — pastille, échéance, mensualités dues,
// chronologie des versements, schéma fr / ar.
import { describe, expect, it } from "vitest";
import { invalid } from "../src/lib/form-errors";
import { DICTS } from "../src/lib/i18n/dict";
import { installmentsDue, loanState, nextDueDate, repaymentTimeline, type Loan, type Repayment } from "../src/lib/loans";
import { loanOptionsSchema } from "../src/lib/schemas";

const loan = (over: Partial<Loan> = {}): Loan => ({
  id: "L1", person: "Cousin Karim", direction: "i_owe", amount: 1000, paid: 0, ...over,
});
const rp = (id: string, amount: number, occurred_on: string, debt_id = "L1"): Repayment => ({
  id, debt_id, amount, occurred_on, account_id: "A1",
});

describe("état d'un prêt", () => {
  it("En cours, Partiel, Soldé, Archivé", () => {
    expect(loanState(loan()).pill).toBe("active");
    expect(loanState(loan({ paid: 400 }))).toEqual({ paid: 400, remaining: 600, pct: 40, status: "active", pill: "partial" });
    expect(loanState(loan({ paid: 1000, status: "paid_off" })).pill).toBe("paid_off");
    expect(loanState(loan({ paid: 200, closed_at: "2026-11-01T00:00:00Z" })).pill).toBe("archived");
  });
});

describe("échéances", () => {
  it("prochaine échéance, ramenée au dernier jour des mois courts", () => {
    expect(nextDueDate(5, "2026-11-03")).toBe("2026-11-05");
    expect(nextDueDate(5, "2026-11-20")).toBe("2026-12-05");
    expect(nextDueDate(31, "2027-02-10")).toBe("2027-02-28");
    expect(nextDueDate(15, "2026-12-20")).toBe("2027-01-15");
  });

  it("mensualités encore dues ce mois-ci (emprunts en cours seulement)", () => {
    const loans: Loan[] = [
      loan({ monthly_installment: 200, due_day: 5, paid: 400 }),
      loan({ id: "L2", person: "Banque", monthly_installment: 500, paid: 0 }),
      loan({ id: "L3", person: "Voisine", direction: "owed_to_me", monthly_installment: 100 }), // prêt accordé : pas une charge
      loan({ id: "L4", person: "Soldé", monthly_installment: 300, paid: 1000, status: "paid_off" }),
      loan({ id: "L5", person: "Fin", amount: 1000, paid: 950, monthly_installment: 200 }), // reste 50 seulement
    ];
    const repayments = [rp("r1", 150, "2026-11-05"), rp("r0", 250, "2026-10-05")];
    expect(installmentsDue(loans, repayments, "2026-11-20")).toEqual({
      items: [
        { id: "L1", person: "Cousin Karim", due: 50 },
        { id: "L2", person: "Banque", due: 500 },
        { id: "L5", person: "Fin", due: 50 },
      ],
      count: 3,
      total: 600,
    });
  });

  it("chronologie : versements reliés et hors compte mêlés, récents d'abord", () => {
    const off = [
      { id: "o1", debt_id: "L1", amount: 150, occurred_on: "2026-10-20", note: "Espèces" },
      { id: "o2", debt_id: "L9", amount: 99, occurred_on: "2026-10-21", note: "" },
    ];
    const tl = repaymentTimeline(loan({ paid: 650 }), [rp("a", 200, "2026-09-05"), rp("b", 300, "2026-10-05"), rp("x", 99, "2026-10-01", "L9")], off);
    expect(tl.entries.map((e) => [e.kind, e.id])).toEqual([["off", "o1"], ["account", "b"], ["account", "a"]]);
    expect(tl.unrecorded).toBe(0);
    // Une part de remboursé sans aucun enregistrement reste visible (reprise d'anciennes données).
    expect(repaymentTimeline(loan({ paid: 700 }), [rp("a", 200, "2026-09-05")]).unrecorded).toBe(500);
  });
});

describe.each(["fr", "ar"] as const)("options d'un prêt (%s)", (lang) => {
  const e = DICTS[lang].errors;
  it("mensualité et jour d'échéance facultatifs, chiffres arabes acceptés", () => {
    expect(loanOptionsSchema(e).parse({ monthly_installment: "٢٠٠٫٥٠", due_day: "٥", account_id: "" }))
      .toEqual({ monthly_installment: 200.5, due_day: 5, account_id: null });
    expect(loanOptionsSchema(e).parse({ monthly_installment: "", due_day: "", account_id: "" }))
      .toEqual({ monthly_installment: null, due_day: null, account_id: null });
  });
  it("jour hors 1–31 : erreur sous le champ", () => {
    const r = loanOptionsSchema(e).safeParse({ monthly_installment: "", due_day: "32", account_id: "" });
    expect(r.success).toBe(false);
    if (!r.success) expect(invalid(r.error)).toEqual({ error: e.invalidDueDay, field: "due_day" });
  });
});
