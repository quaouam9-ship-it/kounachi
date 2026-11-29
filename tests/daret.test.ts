// Lot F : daret ↔ opérations — schémas, traduction des refus de la base (fr / ar)
// et champ du formulaire concerné. Les écritures réelles sont testées de bout en
// bout dans isolation.test.ts.
import { describe, expect, it } from "vitest";
import { contributionLeft, potLeft, roundForMonth, type DaretRound } from "../src/lib/daret";
import { daretErrorMessage, daretRule, transactionErrorField, transactionErrorMessage } from "../src/lib/db-errors";
import { invalid } from "../src/lib/form-errors";
import { DICTS } from "../src/lib/i18n/dict";
import { daretEditSchema, daretPaySchema } from "../src/lib/schemas";

const UUID = "11111111-1111-4111-8111-111111111111";

const round = (over: Partial<DaretRound> = {}): DaretRound => ({
  id: UUID, daret_id: UUID, round_no: 1, month: "2026-11-01",
  contribution_due: 100, contribution_paid: 40, contribution_status: "partial",
  pot_due: 300, pot_received: 0, pot_status: "pending", closed_at: null, ...over,
});

describe.each(["fr", "ar"] as const)("versement de daret (%s)", (lang) => {
  const t = DICTS[lang];
  const e = t.errors;

  it("montant en chiffres arabes, compte facultatif", () => {
    const ok = daretPaySchema(e).safeParse({ round_id: UUID, amount: "٦٠٫٥", account_id: "" });
    expect(ok.success && ok.data).toEqual({ round_id: UUID, amount: 60.5, account_id: undefined });
  });

  it("montant nul ou absent : erreur sous le champ « amount »", () => {
    const r = daretPaySchema(e).safeParse({ round_id: UUID, amount: "٠" });
    expect(r.success).toBe(false);
    if (!r.success) expect(invalid(r.error)).toEqual({ error: e.amountPositive, field: "amount" });
  });

  it("tour inconnu : message dédié", () => {
    const r = daretPaySchema(e).safeParse({ round_id: "x", amount: "10" });
    if (!r.success) expect(invalid(r.error).error).toBe(e.daretRoundNotFound);
  });

  it("modification : conditions absentes = verrouillées (non modifiées)", () => {
    const r = daretEditSchema(e, t.carnet).safeParse({ id: UUID, name: " Voisines " });
    expect(r.success && r.data).toEqual({ id: UUID, name: "Voisines" });
  });

  it("modification : tour au-delà des membres → champ « my_turn »", () => {
    const r = daretEditSchema(e, t.carnet).safeParse({ id: UUID, name: "D", members: "٣", my_turn: "٥" });
    expect(r.success).toBe(false);
    if (!r.success) expect(invalid(r.error)).toEqual({ error: t.carnet.turnTooHigh, field: "my_turn" });
  });

  it.each([
    ["daret_contribution_overpaid", "daretContributionOverpaid", "amount"],
    ['new row for relation "daret_rounds" violates check constraint "daret_rounds_contribution_range"', "daretContributionOverpaid", "amount"],
    ["daret_pot_overpaid", "daretPotOverpaid", "amount"],
    ["daret_pot_not_my_turn", "daretPotNotMyTurn", "amount"],
    ["daret_kind_mismatch", "daretKindMismatch", "kind"],
    ["daret_terms_locked", "daretTermsLocked", "contribution"],
    ["daret_paid_below_linked", "daretPaidBelowLinked", "amount"],
    ["daret_closed", "daretClosed", undefined],
    ["daret_round_not_found", "daretRoundNotFound", undefined],
    ["daret_link_user_locked", "daretLinkUserLocked", undefined],
  ] as const)("refus %s → message traduit et champ", (msg, key, field) => {
    expect(daretRule(msg, e)).toEqual({ error: e[key], field });
    expect(daretErrorMessage({ message: msg }, e)).toEqual({ error: e[key], field });
    // Même refus venant de l'historique (lot B) : message et champ identiques.
    expect(transactionErrorMessage({ code: "23514", message: msg }, e)).toBe(e[key]);
    expect(transactionErrorField({ code: "23514", message: msg }, e)).toBe(field);
  });

  it("daret supprimée alors que des opérations y sont reliées (RESTRICT)", () => {
    expect(daretErrorMessage({ code: "23503", message: "violates foreign key constraint" }, e)).toEqual({
      error: e.daretHasPayments,
    });
  });

  it("les nouveaux textes existent dans les deux langues", () => {
    for (const k of ["daretClosed", "daretContributionOverpaid", "daretPotOverpaid", "daretPotNotMyTurn",
      "daretKindMismatch", "daretTermsLocked", "daretHasPayments"] as const) {
      expect(e[k].length).toBeGreaterThan(5);
    }
    expect(t.carnet.linkedContribution).toContain("{round}");
    expect(t.confirm.transactionDaret).toContain("{daret}");
  });
});

describe("tours", () => {
  it("restes à payer / à recevoir, jamais négatifs", () => {
    expect(contributionLeft(round())).toBe(60);
    expect(contributionLeft(round({ contribution_paid: 100 }))).toBe(0);
    expect(potLeft(round({ pot_received: 120 }))).toBe(180);
    expect(potLeft(round({ pot_due: 0 }))).toBe(0);
  });
  it("tour du mois", () => {
    const rounds = [round({ id: "a", month: "2026-11-01" }), round({ id: "b", month: "2026-12-01" })];
    expect(roundForMonth(rounds, "2026-12-15")?.id).toBe("b");
    expect(roundForMonth(rounds, "2027-01-03")).toBeUndefined();
  });
});
