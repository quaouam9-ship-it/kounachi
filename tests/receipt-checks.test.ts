// Règles de lecture des tickets et contrôles de cohérence (sans OCR : texte fourni).
import { describe, expect, it } from "vitest";
import {
  checkExtraction,
  findAmounts,
  findDate,
  parseReceiptText,
  suggestAccount,
  type ReceiptExtraction,
} from "../src/lib/receipt-core";

const CATS = [
  { name: "Salaire", kind: "income" as const, key: "salary" },
  { name: "Autres revenus", kind: "income" as const, key: "other_income" },
  { name: "Courses & hanout", kind: "expense" as const, key: "groceries" },
  { name: "Loisirs & sorties", kind: "expense" as const, key: "leisure" },
  { name: "Eau & électricité", kind: "expense" as const, key: "utilities" },
  { name: "Transport & carburant", kind: "expense" as const, key: "transport" },
];

describe("lecture des montants et des dates", () => {
  it("montants marocains", () => {
    expect(findAmounts("TOTAL DH   70,60")).toEqual([70.6]);
    expect(findAmounts("MONTANT CRÉDITÉ  8 500,00 MAD")).toEqual([8500]);
    expect(findAmounts("Solde 12 340,55 MAD")).toEqual([12340.55]);
    expect(findAmounts("Index 18 452 / 18 731")).toEqual([]);
    expect(findAmounts("TVA 14 % et taxes 37,45")).toEqual([37.45]);
    expect(findAmounts("Tél 0524 43 21 09")).toEqual([]);
  });
  it("dates, y compris abîmées par l'OCR", () => {
    expect(findDate("Date : 27/11/2026 18:42")).toBe("2026-11-27");
    expect(findDate("22 11/2026 17:03 pompe 4")).toBe("2026-11-22");
    expect(findDate("FACTURE N° 2026-11-778412")).toBeNull();
    expect(findDate("le 31/02/2026")).toBeNull();
  });
});

describe("parseReceiptText", () => {
  it("ticket payé en espèces : le total, pas l'argent donné ni la monnaie rendue", () => {
    const r = parseReceiptText(
      "SUPERMARCHÉ AL AMANE\nDate : 27/11/2026 18:42\nLAIT 1L x2   15,00\nPAIN x4   4,80\nHUILE 1L  21,90\nSUCRE 2KG  15,40\nTHE VERT  13,50\nTOTAL DH  70,60\nESPECES   100,00\nRENDU   29,40",
      CATS,
    );
    expect(r).toMatchObject({ total: 70.6, date: "2026-11-27", kind: "expense", category: "Courses & hanout", payment_method: "cash", confidence: "high" });
  });
  it("facture : le montant à payer, la date d'émission (pas la date limite)", () => {
    const r = parseReceiptText(
      "RÉGIE AUTONOME DE DISTRIBUTION D'EAU ET\nD'ÉLECTRICITÉ\nDate d'émission : 05/11/2026 — Période : octobre 2026\nConsommation électricité (279 kWh) 301,20\nRedevance et location compteur 47,80\nTotal hors taxes 349,00\nTVA 14 % et taxes 37,45\nMONTANT À PAYER (DH) 386,45\nÀ régler avant le 20/11/2026",
      CATS,
    );
    expect(r).toMatchObject({ total: 386.45, date: "2026-11-05", category: "Eau & électricité", confidence: "high" });
    expect(checkExtraction(r, "2026-11-29")).toEqual([]);
  });
  it("avis de crédit : revenu, montant crédité (pas le solde)", () => {
    const r = parseReceiptText(
      "BANQUE ATLAS — AVIS DE CRÉDIT\nDate d'opération : 25/11/2026\nNature : VIREMENT REÇU\nMotif : SALAIRE NOVEMBRE 2026\nMONTANT CRÉDITÉ 8 500,00 MAD\nSolde après opération 12 340,55 MAD",
      CATS,
    );
    expect(r).toMatchObject({ kind: "income", total: 8500, category: "Salaire", payment_method: "transfer" });
  });
  it("total illisible : retrouvé si un montant égale la somme des précédents", () => {
    const r = parseReceiptText("محلبة النور\nالتاريخ:28/11/2026\nحليب\nالمجموع درهم", CATS, {
      digitsText: "28/11/2026\n14,00\n12,00\n10,00\n36,00",
    });
    expect(r).toMatchObject({ total: 36, date: "2026-11-28", category: "Courses & hanout", confidence: "medium" });
  });
  it("catégorie renommée par la personne : toujours retrouvée grâce à sa clé", () => {
    const renamed = CATS.map((c) => (c.key === "groceries" ? { ...c, name: "Mes courses" } : c));
    const r = parseReceiptText("SUPERMARCHÉ AL AMANE\nLe 27/11/2026\nLAIT 15,00\nPAIN 4,80\nTOTAL 19,80", renamed);
    expect(r.category).toBe("Mes courses");
  });
  it("catégorie créée par la personne avec un nom par défaut mais sans clé : pas choisie par erreur", () => {
    const r = parseReceiptText("PHARMACIE IBN SINA\nLe 20/11/2026\nNET A PAYER 52,30", [{ name: "Santé & pharmacie", kind: "expense" }]);
    expect(r.category).toBeNull();
  });
  it("aucun montant : ce n'est pas un document, rien n'est inventé", () => {
    const r = parseReceiptText("Liste de courses\n- tomates\n- pain", CATS);
    expect(r.is_document).toBe(false);
    expect(r.total).toBeNull();
    expect(checkExtraction(r, "2026-11-29")).toEqual(["not_document"]);
  });
});

const base: ReceiptExtraction = {
  is_document: true,
  kind: "expense",
  total: 70.6,
  currency: "MAD",
  date: "2026-11-27",
  merchant: "Supermarché",
  description: "Courses",
  category: "Courses & hanout",
  payment_method: "cash",
  items: [
    { label: "Lait", amount: 15 },
    { label: "Pain", amount: 4.8 },
    { label: "Huile", amount: 21.9 },
    { label: "Sucre", amount: 15.4 },
    { label: "Thé", amount: 13.5 },
  ],
  subtotal: null,
  tax: null,
  confidence: "high",
};
const TODAY = "2026-11-29";

describe("checkExtraction", () => {
  it("ticket cohérent : aucune alerte", () => {
    expect(checkExtraction(base, TODAY)).toEqual([]);
  });
  it("total différent de la somme des lignes : alerte", () => {
    expect(checkExtraction({ ...base, total: 100 }, TODAY)).toContain("items_mismatch");
  });
  it("total = hors taxes + TVA : accepté", () => {
    const bill = { ...base, total: 386.45, items: [{ label: "Conso", amount: 301.2 }, { label: "Redevance", amount: 47.8 }], subtotal: 349, tax: 37.45 };
    expect(checkExtraction(bill, TODAY)).not.toContain("items_mismatch");
  });
  it("pas un document : une seule alerte bloquante", () => {
    expect(checkExtraction({ ...base, is_document: false, total: null }, TODAY)).toEqual(["not_document"]);
  });
  it("montant absent, date absente, date future ou trop ancienne", () => {
    expect(checkExtraction({ ...base, total: null, items: [] }, TODAY)).toContain("no_total");
    expect(checkExtraction({ ...base, date: null }, TODAY)).toContain("no_date");
    expect(checkExtraction({ ...base, date: "2026-12-15" }, TODAY)).toContain("date_future");
    expect(checkExtraction({ ...base, date: "2024-01-01" }, TODAY)).toContain("date_old");
  });
  it("confiance faible et catégorie absente sont signalées", () => {
    const w = checkExtraction({ ...base, confidence: "low", category: null }, TODAY);
    expect(w).toContain("low_confidence");
    expect(w).toContain("no_category");
  });
});

describe("suggestAccount", () => {
  const accounts = [
    { id: "eur", type: "checking", currency: "EUR" },
    { id: "bank", type: "checking", currency: "MAD" },
    { id: "cash", type: "cash", currency: "MAD" },
    { id: "wallet", type: "mobile_wallet", currency: "MAD" },
  ];
  it("espèces → compte Espèces dans la bonne devise", () => {
    expect(suggestAccount({ currency: "MAD", payment_method: "cash" }, accounts, "eur")).toBe("cash");
  });
  it("carte → compte courant dans la bonne devise", () => {
    expect(suggestAccount({ currency: "MAD", payment_method: "card" }, accounts, "eur")).toBe("bank");
  });
  it("wallet → portefeuille mobile", () => {
    expect(suggestAccount({ currency: "MAD", payment_method: "mobile" }, accounts, "eur")).toBe("wallet");
  });
  it("jamais une daret par défaut pour un achat", () => {
    const withDaret = [
      { id: "eur", type: "checking", currency: "EUR" },
      { id: "daret", type: "daret", currency: "MAD" },
    ];
    expect(suggestAccount({ currency: "MAD", payment_method: "cash" }, withDaret, "daret")).toBe("eur");
  });
  it("inconnu → dernier compte utilisé s'il est dans la bonne devise", () => {
    expect(suggestAccount({ currency: "MAD", payment_method: "unknown" }, accounts, "cash")).toBe("cash");
    expect(suggestAccount({ currency: "MAD", payment_method: "unknown" }, accounts, "eur")).toBe("bank");
  });
});
