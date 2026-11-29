// Lot G : lecture des SMS bancaires marocains (français et arabe), filtre OTP.
// Messages rédigés sur le modèle des notifications réelles des banques
// (montants, comptes et cartes fictifs).
import { describe, expect, it } from "vitest";
import { containsOtp, parseAmount, parseBankSms } from "../src/lib/bank-sms-parser";

type Expected = {
  kind: "withdrawal" | "income" | "expense";
  amount: number;
  currency?: string;
  bank?: string;
  label?: string;
  date?: string | null;
};

const CASES: [string, string, Expected][] = [
  ["CIH retrait GAB",
    "CIH BANK: Retrait GAB de 500,00 DH effectué le 12/11/2026 à 18:42 avec votre carte ****4821. Solde disponible: 3 240,50 DH",
    { kind: "withdrawal", amount: 500, bank: "CIH", date: "2026-11-12T18:42:00+01:00" }],
  ["Attijariwafa paiement carte",
    "Attijariwafa bank: Paiement par carte de 1 249,90 MAD chez MARJANE CALIFORNIE le 03/11/26. Si vous n'êtes pas à l'origine, appelez le 0522...",
    { kind: "expense", amount: 1249.9, bank: "Attijariwafa", label: "MARJANE CALIFORNIE", date: "2026-11-03T12:00:00+01:00" }],
  ["BCP virement reçu",
    "Banque Populaire : Virement reçu de la part de SOCIETE ATLAS SARL d'un montant de 8.500,00 DH sur votre compte ***7712 le 28/11/2026",
    { kind: "income", amount: 8500, bank: "BCP", label: "SOCIETE ATLAS SARL" }],
  ["Bank of Africa débit facture",
    "BANK OF AFRICA - Votre compte a été débité de 312,40 DH : facture LYDEC du 15-11-2026.",
    { kind: "expense", amount: 312.4, bank: "Bank of Africa", label: "LYDEC" }],
  ["Al Barid Bank crédit",
    "Al Barid Bank: votre compte a été crédité de 2000 DHS (versement). Nouveau solde : 4 150,00 DHS",
    { kind: "income", amount: 2000, bank: "Al Barid Bank" }],
  ["Cash Plus transfert envoyé",
    "Cash Plus: transfert envoyé de 750 MAD au bénéficiaire: Fatima Z. Frais 15 MAD. Ref 88231",
    { kind: "expense", amount: 750, bank: "Cash Plus" }],
  ["Montant avant la devise inversée (MAD 1,250.00)",
    "CIH: Achat de MAD 1,250.00 chez DECATHLON le 02/11/2026 14h05",
    { kind: "expense", amount: 1250, bank: "CIH", label: "DECATHLON", date: "2026-11-02T14:05:00+01:00" }],
  ["Prélèvement",
    "Crédit du Maroc : prélèvement de 99,00 DH en faveur de MAROC TELECOM le 01/12/2026",
    { kind: "expense", amount: 99, bank: "Crédit du Maroc" }],
  ["Arabe : سحب من الشباك الآلي (chiffres arabes)",
    "البنك الشعبي: تم سحب مبلغ ٤٠٠٫٠٠ درهم من الشباك الآلي بتاريخ ١٢/١١/٢٠٢٦. الرصيد: ١٬٢٠٠٫٠٠ درهم",
    { kind: "withdrawal", amount: 400, bank: "BCP", date: "2026-11-12T12:00:00+01:00" }],
  ["Arabe : إيداع / تحويل وارد",
    "التجاري وفا بنك: تم إيداع مبلغ 3500 درهم في حسابكم عبر تحويل وارد من محمد العلوي",
    { kind: "income", amount: 3500, bank: "Attijariwafa" }],
  ["Arabe : أداء بالبطاقة",
    "بريد بنك: تم أداء 86,50 درهم بالبطاقة لدى صيدلية النور بتاريخ 20/11/2026",
    { kind: "expense", amount: 86.5, bank: "Al Barid Bank", label: "صيدلية النور" }],
  ["Arabe : شراء (chiffres persans)",
    "CIH: شراء بمبلغ ۲۵۰ درهم عند كارفور",
    { kind: "expense", amount: 250, bank: "CIH", label: "كارفور" }],
  ["Salaire",
    "BMCI: Virement salaire NOVEMBRE de 12 400,00 MAD crédité sur votre compte.",
    { kind: "income", amount: 12400, bank: "BMCI" }],
  ["Retrait DAB sans banque reconnue",
    "Retrait DAB 200 DH le 05/11/2026 10:15. Carte 5412****9921",
    { kind: "withdrawal", amount: 200, bank: "", date: "2026-11-05T10:15:00+01:00" }],
  ["Paiement en euros",
    "Société Générale: paiement carte 45,99 EUR chez AMAZON EU le 07/11/2026",
    { kind: "expense", amount: 45.99, currency: "EUR", bank: "Société Générale", label: "AMAZON EU" }],
  ["Le solde n'est jamais pris pour le montant",
    "Solde disponible: 9 999,00 DH. CIH: paiement de 60 DH chez TAXI.",
    { kind: "expense", amount: 60, bank: "CIH" }],
];

describe("SMS bancaires (fr / ar)", () => {
  it.each(CASES)("%s", (_title, sms, exp) => {
    const r = parseBankSms(sms);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.operation_kind).toBe(exp.kind);
    expect(r.data.amount).toBe(exp.amount);
    expect(r.data.currency).toBe(exp.currency ?? "MAD");
    if (exp.bank !== undefined) expect(r.data.bank_label).toBe(exp.bank);
    if (exp.label !== undefined) expect(r.data.merchant_or_ref).toBe(exp.label);
    if (exp.date !== undefined) expect(r.data.occurred_at).toBe(exp.date);
    // Jamais de numéro de carte ou de compte dans le libellé conservé.
    expect(r.data.merchant_or_ref).not.toMatch(/\d{4,}|\*{2,}/);
  });

  it.each([
    "CIH: Votre code OTP est 482913. Ne le communiquez à personne.",
    "Attijariwafa: code de confirmation 5521 pour votre paiement de 1 200 DH chez JUMIA",
    "BCP 3D Secure : saisissez le code 774411 pour valider l'achat de 349,00 MAD",
    "رمز التحقق الخاص بك هو 556677 لعملية أداء 200 درهم",
    "كود التفعيل: 9988. لا تشاركه مع أي أحد",
    "Votre code de sécurité : 1234",
  ])("OTP rejeté sans analyse : %s", (sms) => {
    expect(containsOtp(sms)).toBe(true);
    expect(parseBankSms(sms)).toEqual({ ok: false, reason: "otp" });
  });

  it("message sans opération reconnue ou sans montant", () => {
    expect(parseBankSms("Bonjour, votre nouvelle carte est disponible en agence.")).toEqual({ ok: false, reason: "unrecognized" });
    expect(parseBankSms("CIH: paiement effectué chez MARJANE.")).toEqual({ ok: false, reason: "no_amount" });
    expect(parseBankSms("   ")).toEqual({ ok: false, reason: "empty" });
  });

  it("formats de montants", () => {
    expect(parseAmount("1 500,00")).toBe(1500);
    expect(parseAmount("1.500,00")).toBe(1500);
    expect(parseAmount("1,500.00")).toBe(1500);
    expect(parseAmount("500.5")).toBe(500.5);
    expect(parseAmount("12 400")).toBe(12400);
    expect(parseAmount("0")).toBeNull();
  });
});
