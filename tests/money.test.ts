// Montants (charte v1.1) : espace fine insécable, signe, devise hors du bloc LTR.
import { describe, expect, it } from "vitest";
import { currencyLabel, formatAmountNumber, formatMoney, moneyParts } from "../src/lib/format";

const N = " ";

describe("formatAmountNumber", () => {
  it("milliers séparés par une espace fine insécable, virgule décimale", () => {
    expect(formatAmountNumber(1435.1)).toBe(`1${N}435,10`);
    expect(formatAmountNumber(8500)).toBe(`8${N}500,00`);
    expect(formatAmountNumber(1234567.891)).toBe(`1${N}234${N}567,89`);
    expect(formatAmountNumber("70.6")).toBe("70,60");
    expect(formatAmountNumber(0)).toBe("0,00");
  });
  it("signe collé au nombre, vrai signe moins", () => {
    expect(formatAmountNumber(-25)).toBe("−25,00");
    expect(formatAmountNumber(64.9, "−")).toBe("−64,90");
    expect(formatAmountNumber(3000, "+")).toBe(`+3${N}000,00`);
  });
  it("uniquement des chiffres 0–9", () => {
    expect(formatAmountNumber(9876543.21)).toMatch(/^[0-9 ,]+$/);
  });
});

describe("devise", () => {
  it("dirham : DH en français, درهم en arabe", () => {
    expect(currencyLabel("MAD", "fr-FR")).toBe("DH");
    expect(currencyLabel("MAD", "ar-MA")).toBe("درهم");
    expect(currencyLabel("EUR", "ar-MA")).toBe("€");
    expect(currencyLabel("XOF", "fr-FR")).toBe("XOF");
  });
  it("moneyParts sépare le nombre et la devise", () => {
    expect(moneyParts(2500, "MAD", "ar-MA")).toEqual({ number: `2${N}500,00`, currency: "درهم" });
  });
});

describe("formatMoney (textes)", () => {
  it("français : nombre, espace fine, devise", () => {
    expect(formatMoney(1435.1, "MAD", "fr-FR")).toBe(`1${N}435,10${N}DH`);
    expect(formatMoney(25, "EUR", "fr-FR", "−")).toBe(`−25,00${N}€`);
  });
  it("arabe : nombre isolé en LTR (U+2066…U+2069), devise hors du bloc", () => {
    expect(formatMoney(-120, "MAD", "ar-MA")).toBe(`⁦−120,00⁩${N}درهم`);
  });
});
