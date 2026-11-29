// Lot G : empreintes, jeton, route d'ingestion (client simulé), préférences,
// traduction des refus (fr / ar). Les écritures réelles sont testées de bout en
// bout dans isolation.test.ts.
import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createHash } from "node:crypto";
import { bankErrorMessage, handleIngest, newBankToken, smsFingerprint } from "../src/lib/bank-sms";
import { invalid } from "../src/lib/form-errors";
import { DICTS } from "../src/lib/i18n/dict";
import { bankSettingsSchema } from "../src/lib/schemas";

const UUID_A = "11111111-1111-4111-8111-111111111111";
const UUID_B = "22222222-2222-4222-8222-222222222222";
const TOKEN = "kn_" + "x".repeat(43);

function fakeClient(result: { data?: unknown; error?: { message: string } | null }) {
  const rpc = vi.fn().mockResolvedValue({ data: result.data ?? null, error: result.error ?? null });
  return { client: { rpc } as unknown as SupabaseClient, rpc };
}

const req = (body: string, headers: Record<string, string> = {}) =>
  new Request("http://localhost/api/bank-notifications/ingest", { method: "POST", body, headers });

describe("empreinte et jeton", () => {
  it("un renvoi identique (espaces, casse, chiffres arabes) a la même empreinte", () => {
    const a = smsFingerprint("CIH: Retrait GAB de 500 DH");
    expect(smsFingerprint("  cih:   retrait gab de ٥٠٠ DH ")).toBe(a);
    expect(smsFingerprint("CIH: Retrait GAB de 501 DH")).not.toBe(a);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });
  it("jeton aléatoire, seule l'empreinte SHA-256 est stockée", () => {
    const one = newBankToken();
    const two = newBankToken();
    expect(one.token).toMatch(/^kn_[A-Za-z0-9_-]{43}$/);
    expect(one.token).not.toBe(two.token);
    expect(one.hash).toBe(createHash("sha256").update(one.token).digest("hex"));
  });
});

describe("route d'ingestion (Bearer)", () => {
  it("sans jeton : 401, rien n'est envoyé", async () => {
    const { client, rpc } = fakeClient({});
    expect(await handleIngest(req("CIH retrait 100 DH"), client)).toEqual({ status: 401, body: { status: "unauthorized" } });
    expect(rpc).not.toHaveBeenCalled();
  });
  it("OTP : 202 et rien n'est envoyé à la base", async () => {
    const { client, rpc } = fakeClient({});
    const r = await handleIngest(req("Votre code OTP est 123456", { authorization: `Bearer ${TOKEN}` }), client);
    expect(r).toEqual({ status: 202, body: { status: "ignored_otp" } });
    expect(rpc).not.toHaveBeenCalled();
  });
  it("message illisible : 422", async () => {
    const { client } = fakeClient({});
    const r = await handleIngest(req("Bonjour, votre carte est prête.", { authorization: `Bearer ${TOKEN}` }), client);
    expect(r.status).toBe(422);
  });
  it("JSON { text } : champs extraits seulement, jamais le texte", async () => {
    const { client, rpc } = fakeClient({ data: "pending" });
    const sms = "CIH: Retrait GAB de 500,00 DH le 12/11/2026 à 18:42. Solde 3 240,50 DH";
    const r = await handleIngest(
      req(JSON.stringify({ text: sms }), { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" }),
      client,
    );
    expect(r).toEqual({ status: 200, body: { status: "pending" } });
    const [fn, args] = rpc.mock.calls[0];
    expect(fn).toBe("ingest_bank_notification");
    expect(args).toMatchObject({
      p_token: TOKEN,
      p_dedup_hash: smsFingerprint(sms),
      p_operation_kind: "withdrawal",
      p_amount: 500,
      p_currency: "MAD",
      p_bank_label: "CIH",
      p_occurred_at: "2026-11-12T18:42:00+01:00",
    });
    expect(JSON.stringify(args)).not.toContain("Solde");
  });
  it("refus de la base : jeton invalide 401, désactivé 403", async () => {
    const auth = { authorization: `Bearer ${TOKEN}` };
    expect((await handleIngest(req("CIH paiement 10 DH", auth), fakeClient({ error: { message: "bank_token_invalid" } }).client)).status).toBe(401);
    expect((await handleIngest(req("CIH paiement 10 DH", auth), fakeClient({ error: { message: "bank_sync_disabled" } }).client)).status).toBe(403);
  });
  it("JSON mal formé : 400", async () => {
    const r = await handleIngest(req("{oops", { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" }), fakeClient({}).client);
    expect(r.status).toBe(400);
  });
});

describe.each(["fr", "ar"] as const)("préférences et refus (%s)", (lang) => {
  const e = DICTS[lang].errors;
  it("activer exige un compte bancaire par défaut", () => {
    const r = bankSettingsSchema(e).safeParse({ enabled: "on", mode: "manual" });
    expect(r.success).toBe(false);
    if (!r.success) expect(invalid(r.error)).toEqual({ error: e.bankAccountMissing, field: "default_bank_account_id" });
  });
  it("compte Espèces différent du compte bancaire", () => {
    const r = bankSettingsSchema(e).safeParse({ enabled: "on", default_bank_account_id: UUID_A, cash_account_id: UUID_A });
    if (!r.success) expect(invalid(r.error)).toEqual({ error: e.transferSameAccount, field: "cash_account_id" });
    const ok = bankSettingsSchema(e).safeParse({ enabled: "on", mode: "auto", default_bank_account_id: UUID_A, cash_account_id: UUID_B });
    expect(ok.success && ok.data).toEqual({ enabled: true, mode: "auto", default_bank_account_id: UUID_A, cash_account_id: UUID_B });
  });
  it("désactivé par défaut, validation manuelle par défaut", () => {
    const r = bankSettingsSchema(e).safeParse({});
    expect(r.success && r.data).toEqual({ enabled: false, mode: "manual", default_bank_account_id: undefined, cash_account_id: undefined });
  });
  it.each([
    ["bank_sync_disabled", "bankSyncDisabled", undefined],
    ["bank_account_missing", "bankAccountMissing", "default_bank_account_id"],
    ["cash_account_missing", "cashAccountMissing", "cash_account_id"],
    ["bank_notification_not_found", "bankNotificationNotFound", undefined],
    ["transfer_currency_mismatch", "transferCurrencyMismatch", undefined],
  ] as const)("refus %s traduit", (msg, key, field) => {
    expect(bankErrorMessage({ message: msg }, e)).toEqual(field ? { error: e[key], field } : { error: e[key] });
  });
});
