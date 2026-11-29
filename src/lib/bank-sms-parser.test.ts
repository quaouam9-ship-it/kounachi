// SMS bancaires marocains (FR / AR) : retraits, virements reçus, dépenses,
// et messages pièges (codes de sécurité) rejetés avant toute analyse ou écriture.
// Messages rédigés sur le modèle des notifications des banques ; montants,
// cartes et comptes fictifs.
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { handleIngest, submitPastedSms } from "./bank-sms";
import { containsOtp, parseBankSms, type BankOperationKind } from "./bank-sms-parser";
import { DICTS } from "./i18n/dict";

type Case = {
  sms: string;
  kind: BankOperationKind;
  amount: number;
  bank?: string;
  label?: string;
  datePrefix?: string;
  /** Numéros (carte, compte, solde…) qui ne doivent jamais ressortir. */
  secrets?: string[];
};

function expectParsed(c: Case) {
  const r = parseBankSms(c.sms);
  expect(r.ok, c.sms).toBe(true);
  if (!r.ok) return;
  expect(r.data.operation_kind).toBe(c.kind);
  expect(r.data.amount).toBe(c.amount);
  expect(r.data.currency).toBe("MAD"); // DH, MAD ou درهم
  if (c.bank !== undefined) expect(r.data.bank_label).toBe(c.bank);
  if (c.label !== undefined) expect(r.data.merchant_or_ref).toBe(c.label);
  if (c.datePrefix) expect(r.data.occurred_at?.startsWith(c.datePrefix)).toBe(true);
  // Aucune fuite de numéro de carte ou de compte dans les champs gardés.
  const kept = JSON.stringify(r.data);
  expect(kept).not.toMatch(/\d{4,}\*|\*{2,}/);
  for (const secret of c.secrets ?? []) expect(kept).not.toContain(secret);
}

// ---------------------------------------------------------------------------
// Retraits GAB / espèces
// ---------------------------------------------------------------------------
const WITHDRAWALS: [string, Case][] = [
  ["FR · CIH, carte masquée et solde", {
    sms: "CIH BANK: Retrait espèces de 1 000,00 DH au GAB AGDAL le 14/11/2026 08:12. Carte N° 4485********1234. Solde: 12 340,00 DH",
    kind: "withdrawal", amount: 1000, bank: "CIH", datePrefix: "2026-11-14T08:12",
    secrets: ["4485", "1234", "12340", "12 340"],
  }],
  ["AR · chiffres ٠–٩ et séparateurs ٬ / ٫", {
    sms: "بنك افريقيا: سحب نقدي بمبلغ ١٬٥٠٠٫٠٠ درهم من الشباك الآلي ببطاقتكم رقم ٤٥٣٢****٧٧٨٨ يوم ٠٣/١٢/٢٠٢٦",
    kind: "withdrawal", amount: 1500, bank: "Bank of Africa", datePrefix: "2026-12-03",
    secrets: ["4532", "7788"],
  }],
  ["AR · chiffres persans ۰–۹", {
    sms: "التجاري وفا بنك: سحب ۲۰۰ درهم من الصراف الآلي",
    kind: "withdrawal", amount: 200, bank: "Attijariwafa",
  }],
  ["FR · DAB, MAD", {
    sms: "Al Barid Bank: retrait DAB 300 MAD effectué avec la carte 5412 **** **** 9921",
    kind: "withdrawal", amount: 300, bank: "Al Barid Bank", secrets: ["5412", "9921"],
  }],
  ["AR · رصيد ignoré, compte masqué", {
    sms: "البنك الشعبي: تم سحب ٢٠٠٠ درهم من حسابكم رقم ****٨٨١٢. الرصيد المتبقي: ٩٬٤٥٠٫٠٠ درهم",
    kind: "withdrawal", amount: 2000, bank: "BCP", secrets: ["8812", "9450"],
  }],
];

// ---------------------------------------------------------------------------
// Virements reçus / crédits
// ---------------------------------------------------------------------------
const INCOMES: [string, Case][] = [
  ["FR · virement reçu, MAD", {
    sms: "BCP: Virement reçu de la part de M. KARIMI d'un montant de 2 500,00 MAD le 05/11/2026",
    kind: "income", amount: 2500, bank: "BCP", datePrefix: "2026-11-05",
  }],
  ["FR · compte crédité, DH", {
    sms: "CIH: Votre compte ****3321 a été crédité de 4 000 DH (virement SOCIETE NOUR).",
    kind: "income", amount: 4000, bank: "CIH", secrets: ["3321"],
  }],
  ["AR · تم إيداع (chiffres arabes)", {
    sms: "تم إيداع مبلغ ٥٠٠٠ درهم في حسابكم",
    kind: "income", amount: 5000,
  }],
  ["AR · تحويل وارد من طرف", {
    sms: "Cash Plus: تحويل وارد بقيمة 750 DH من طرف سعيد",
    kind: "income", amount: 750, bank: "Cash Plus", label: "سعيد",
  }],
];

// ---------------------------------------------------------------------------
// Dépenses : TPE, prélèvements, virements émis, factures
// ---------------------------------------------------------------------------
const EXPENSES: [string, Case][] = [
  ["FR · paiement TPE", {
    sms: "Attijariwafa: Paiement TPE de 356,40 DH chez ACIMA MAARIF le 20/11/2026",
    kind: "expense", amount: 356.4, bank: "Attijariwafa", label: "ACIMA MAARIF",
  }],
  ["FR · prélèvement, MAD", {
    sms: "BMCI: Prélèvement de 149,00 MAD en faveur de MAROC TELECOM",
    kind: "expense", amount: 149, bank: "BMCI",
  }],
  ["FR · virement émis", {
    sms: "CIH: Virement émis de 1 200,00 DH vers HASSAN B. effectué le 21/11/2026 depuis le compte ****4410",
    kind: "expense", amount: 1200, bank: "CIH", secrets: ["4410"],
  }],
  ["FR · facture", {
    sms: "Bank of Africa: Paiement facture REDAL 245,30 DH",
    kind: "expense", amount: 245.3, bank: "Bank of Africa", label: "REDAL",
  }],
  ["AR · اقتطاع لفائدة (٫)", {
    sms: "تم اقتطاع 99٫00 درهم لفائدة اتصالات المغرب",
    kind: "expense", amount: 99, label: "اتصالات المغرب",
  }],
  ["AR · أداء بالبطاقة عند", {
    sms: "أداء بالبطاقة: 120 درهم عند مخبزة الأمل",
    kind: "expense", amount: 120, label: "مخبزة الأمل",
  }],
  ["FR · le mot « code » d'un commerce n'est pas un code de sécurité", {
    sms: "CIH: paiement de 50 DH chez CODE BAR CAFE",
    kind: "expense", amount: 50, bank: "CIH", label: "CODE BAR CAFE",
  }],
];

describe("retraits GAB / espèces (FR / AR)", () => {
  it.each(WITHDRAWALS)("%s", (_t, c) => expectParsed(c));
});
describe("virements reçus (FR / AR)", () => {
  it.each(INCOMES)("%s", (_t, c) => expectParsed(c));
});
describe("dépenses : TPE, prélèvements, virements émis, factures (FR / AR)", () => {
  it.each(EXPENSES)("%s", (_t, c) => expectParsed(c));
});

// ---------------------------------------------------------------------------
// Messages pièges : codes de sécurité
// ---------------------------------------------------------------------------
const TRAPS = [
  "CIH: OTP 123456 pour le paiement de 500 DH chez JUMIA. Ne le communiquez jamais.",
  "Attijariwafa 3D Secure : code 554433 pour valider l'achat de 1 299,00 MAD",
  "BCP 3D-Secure: 778899",
  "Votre code de confirmation : 7788 (retrait GAB de 2 000 DH)",
  "Votre mot de passe à usage unique est 1234",
  "رمز التحقق: 445566 لعملية أداء 300 درهم",
  "كود 9911 لتأكيد سحب ١٠٠٠ درهم",
  "رمز التأكيد الخاص بك هو ٣٣٢٢١١",
];

describe("messages pièges : codes de sécurité", () => {
  it.each(TRAPS)("rejeté avant toute analyse : %s", (sms) => {
    expect(containsOtp(sms)).toBe(true);
    // Rien n'est extrait : ni montant, ni sens.
    expect(parseBankSms(sms)).toEqual({ ok: false, reason: "otp" });
  });

  it("route : un OTP ne déclenche aucune écriture (seule la garde de débit est consultée)", async () => {
    const rpc = vi.fn(async (fn: string, _args?: Record<string, unknown>) =>
      fn === "bank_ingest_guard"
        ? { data: { allowed: true, token_valid: true }, error: null }
        : { data: "pending", error: null },
    );
    const client = { rpc } as unknown as SupabaseClient;
    for (const sms of TRAPS) {
      const r = await handleIngest(
        new Request("http://x/api", { method: "POST", body: sms, headers: { authorization: `Bearer kn_${"t".repeat(43)}` } }),
        client,
      );
      expect(r).toEqual({ status: 202, body: { status: "ignored_otp" } });
    }
    expect(rpc.mock.calls.some(([fn]) => fn === "ingest_bank_notification")).toBe(false);
    // La garde ne reçoit que des empreintes : jamais le texte du message.
    for (const [, args] of rpc.mock.calls) expect(JSON.stringify(args)).not.toMatch(/OTP|رمز|كود|code/i);
  });

  it("collage : un OTP est refusé sans aucune lecture ni écriture en base", async () => {
    const from = vi.fn();
    const rpc = vi.fn();
    const client = { from, rpc } as unknown as SupabaseClient;
    for (const lang of ["fr", "ar"] as const) {
      const r = await submitPastedSms(client, "11111111-1111-4111-8111-111111111111", TRAPS[5], DICTS[lang]);
      expect(r).toEqual({ error: DICTS[lang].errors.smsOtp, field: "sms" });
    }
    expect(from).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("compatibilité navigateurs (iPhone avec Safari < 16.4)", () => {
  it("aucun lookbehind (?<! / ?<=) dans l'analyseur, chargé aussi côté navigateur", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(new URL("./bank-sms-parser.ts", import.meta.url), "utf8")
      .split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
    expect(src).not.toMatch(/\(\?<[!=]/);
  });

  it("devise avant le montant : reconnue après un espace ou un deux-points, ignorée collée à un mot", () => {
    const ok = parseBankSms("CIH: paiement de MAD 250,00 chez MARJANE le 12/11");
    expect(ok.ok && ok.data.amount).toBe(250);
    const colon = parseBankSms("Achat par carte. Montant: DH 99,50 - JUMIA");
    expect(colon.ok && colon.data.amount).toBe(99.5);
    // « Ahmad 300 » : « mad » fait partie d'un mot, ce n'est pas une devise.
    const glued = parseBankSms("Paiement chez Ahmad 300 effectue");
    expect(glued.ok).toBe(false);
  });
});
