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

type Rpc = { data?: unknown; error?: { message: string } | null };

/**
 * Client simulé : la garde de débit (bank_ingest_guard) répond « autorisé,
 * jeton valide » sauf indication contraire ; l'ingestion répond `ingest`.
 */
function fakeClient(ingest: Rpc = {}, guard: Rpc | Rpc[] = { data: { allowed: true, token_valid: true } }) {
  const guards = Array.isArray(guard) ? [...guard] : null;
  const rpc = vi.fn(async (fn: string, _args?: Record<string, unknown>) => {
    if (fn === "bank_ingest_guard") {
      const g = guards ? (guards.shift() ?? guards[guards.length - 1]) : guard as Rpc;
      return { data: g?.data ?? null, error: g?.error ?? null };
    }
    return { data: ingest.data ?? null, error: ingest.error ?? null };
  });
  return { client: { rpc } as unknown as SupabaseClient, rpc };
}
const ingestCalls = (rpc: ReturnType<typeof vi.fn>) => rpc.mock.calls.filter(([fn]) => fn === "ingest_bank_notification");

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
  it("sans jeton : la garde compte l'essai pour l'IP, puis 401 ; rien n'est ingéré", async () => {
    const { client, rpc } = fakeClient({}, { data: { allowed: true, token_valid: false } });
    expect(await handleIngest(req("CIH retrait 100 DH", { "x-forwarded-for": "203.0.113.9, 10.0.0.1" }), client))
      .toEqual({ status: 401, body: { status: "unauthorized" } });
    const [fn, args] = rpc.mock.calls[0];
    expect(fn).toBe("bank_ingest_guard");
    // Empreintes seulement : ni le jeton ni l'IP en clair.
    expect(args).toEqual({
      p_token_hash: null,
      p_ip_hash: createHash("sha256").update("ip:203.0.113.9").digest("hex"),
    });
    expect(ingestCalls(rpc)).toHaveLength(0);
  });
  it("la garde reçoit l'empreinte du jeton, jamais le jeton", async () => {
    const { client, rpc } = fakeClient({ data: "pending" });
    await handleIngest(req("CIH: paiement de 10 DH", { authorization: `Bearer ${TOKEN}` }), client);
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_token_hash: createHash("sha256").update(TOKEN).digest("hex") });
    expect(JSON.stringify(rpc.mock.calls[0][1])).not.toContain(TOKEN);
  });
  it("OTP : 202 et rien n'est envoyé à l'ingestion", async () => {
    const { client, rpc } = fakeClient({});
    const r = await handleIngest(req("Votre code OTP est 123456", { authorization: `Bearer ${TOKEN}` }), client);
    expect(r).toEqual({ status: 202, body: { status: "ignored_otp" } });
    expect(ingestCalls(rpc)).toHaveLength(0);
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
    const [, args] = ingestCalls(rpc)[0];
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

describe("limitation de débit", () => {
  const auth = { authorization: `Bearer ${TOKEN}` };

  it("429 avec Retry-After et message français ; rien n'est ingéré", async () => {
    const { client, rpc } = fakeClient({ data: "pending" }, { data: { allowed: false, reason: "minute", retry_after: 21 } });
    const r = await handleIngest(req("CIH: paiement de 10 DH", auth), client);
    expect(r).toEqual({
      status: 429,
      body: { status: "rate_limited", error: "Trop de requêtes : réessayez dans 21 s.", retry_after: 21 },
      headers: { "Retry-After": "21" },
    });
    expect(ingestCalls(rpc)).toHaveLength(0);
  });

  it("message arabe si Accept-Language: ar", async () => {
    const { client } = fakeClient({}, { data: { allowed: false, reason: "ip", retry_after: 840.2 } });
    const r = await handleIngest(req("x", { ...auth, "accept-language": "ar-MA,ar;q=0.9,fr;q=0.8" }), client);
    expect(r.status).toBe(429);
    expect(r.headers).toEqual({ "Retry-After": "841" });
    expect(r.body.error).toBe("طلبات كثيرة جداً: أعد المحاولة بعد 841 ثانية.");
  });

  it("sous charge : acceptées, puis 429, puis de nouveau acceptées après la fenêtre", async () => {
    const allowed = { data: { allowed: true, token_valid: true } };
    const denied = { data: { allowed: false, reason: "minute", retry_after: 60 } };
    // 30 autorisées, 2 refusées, puis la fenêtre se rouvre.
    const { client, rpc } = fakeClient({ data: "pending" }, [...Array(30).fill(allowed), denied, denied, allowed]);
    const statuses: number[] = [];
    for (let i = 0; i < 33; i++) statuses.push((await handleIngest(req(`CIH: paiement de ${i + 1} DH`, auth), client)).status);
    expect(statuses.slice(0, 30).every((s) => s === 200)).toBe(true);
    expect(statuses.slice(30, 32)).toEqual([429, 429]);
    expect(statuses[32]).toBe(200);
    expect(ingestCalls(rpc)).toHaveLength(31); // jamais pendant le refus
  });

  it("garde indisponible : 503 (on ne laisse pas passer sans compter)", async () => {
    const { client, rpc } = fakeClient({ data: "pending" }, { error: { message: "connection refused" } });
    expect((await handleIngest(req("CIH: paiement de 10 DH", auth), client)).status).toBe(503);
    expect(ingestCalls(rpc)).toHaveLength(0);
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
