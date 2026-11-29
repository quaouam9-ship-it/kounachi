// Lot G : messages bancaires — empreintes, jeton mobile, réception, préférences,
// validation, collage manuel. Reçoit un client Supabase : soumis à la RLS pour
// la personne connectée, ou « anon » pour la route d'ingestion (le jeton y
// remplace la session, vérifié par la base). Partagé par les Server Actions,
// la route et les tests. Le texte du SMS n'est jamais enregistré : seulement
// les champs extraits et une empreinte SHA-256 pour ignorer les renvois.
import { createHash, randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { parseBankSms, MAX_SMS_LENGTH, type ParsedBankSms } from "./bank-sms-parser";
import { toLatinDigits } from "./digits";
import { transactionErrorMessage } from "./db-errors";
import { invalid } from "./form-errors";
import type { Dict } from "./i18n/dict";
import { bankSettingsSchema } from "./schemas";

export type BankResult = { error?: string; notice?: string; field?: string; token?: string };

const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

/** Empreinte d'un SMS (espaces, casse et chiffres arabes neutralisés) : un renvoi identique a la même. */
export function smsFingerprint(text: string) {
  return sha256(toLatinDigits(text).replace(/\s+/g, " ").trim().toLowerCase());
}

/** Jeton personnel : 32 octets aléatoires ; seule son empreinte SHA-256 est stockée. */
export function newBankToken() {
  const token = `kn_${randomBytes(32).toString("base64url")}`;
  return { token, hash: sha256(token) };
}

/** Refus de la base liés aux messages bancaires et aux transferts → message clair (fr / ar). */
export function bankErrorMessage(error: { code?: string; message?: string } | null | undefined, e: Dict["errors"]) {
  const msg = error?.message ?? "";
  if (msg.includes("bank_sync_disabled")) return { error: e.bankSyncDisabled };
  if (msg.includes("bank_account_missing")) return { error: e.bankAccountMissing, field: "default_bank_account_id" };
  if (msg.includes("cash_account_missing")) return { error: e.cashAccountMissing, field: "cash_account_id" };
  if (msg.includes("bank_notification_not_found")) return { error: e.bankNotificationNotFound };
  if (msg.includes("transfer_currency_mismatch")) return { error: e.transferCurrencyMismatch };
  if (msg.includes("transfer_same_account")) return { error: e.transferSameAccount, field: "cash_account_id" };
  if (msg.includes("bank_notifications_user_id_dedup_hash_key") || error?.code === "23505") return { error: e.bankDuplicate };
  return { error: transactionErrorMessage(error, e) };
}

// ---------------------------------------------------------------------------
// Réception depuis le téléphone (route /api/bank-notifications/ingest)
// ---------------------------------------------------------------------------
export type IngestResponse = { status: number; body: { status: string } };

/**
 * Corps accepté : texte brut, ou JSON { "text": "…" } / { "sms": "…" }.
 * Réponses : 200 (pending / applied / duplicate_ignored / duplicate),
 * 202 (OTP ignoré, rien enregistré), 401 (jeton), 403 (désactivé), 422 (illisible).
 */
export async function handleIngest(request: Request, anon: SupabaseClient): Promise<IngestResponse> {
  const auth = request.headers.get("authorization") ?? "";
  const token = auth.match(/^Bearer\s+(\S{32,200})$/i)?.[1];
  if (!token) return { status: 401, body: { status: "unauthorized" } };

  let text = "";
  const raw = (await request.text()).slice(0, MAX_SMS_LENGTH * 4);
  if ((request.headers.get("content-type") ?? "").includes("json")) {
    try {
      const json = JSON.parse(raw) as { text?: unknown; sms?: unknown; message?: unknown };
      const value = json.text ?? json.sms ?? json.message;
      text = typeof value === "string" ? value : "";
    } catch {
      return { status: 400, body: { status: "bad_request" } };
    }
  } else {
    text = raw;
  }

  const parsed = parseBankSms(text);
  // OTP : rien n'est envoyé à la base, rien n'est conservé.
  if (!parsed.ok && parsed.reason === "otp") return { status: 202, body: { status: "ignored_otp" } };
  if (!parsed.ok) return { status: 422, body: { status: parsed.reason } };

  const { data, error } = await anon.rpc("ingest_bank_notification", {
    p_token: token,
    p_dedup_hash: smsFingerprint(text),
    ...rpcFields(parsed.data),
  });
  if (error) {
    if (error.message.includes("bank_token_invalid")) return { status: 401, body: { status: "unauthorized" } };
    if (error.message.includes("bank_sync_disabled")) return { status: 403, body: { status: "disabled" } };
    if (error.message.includes("account_missing")) return { status: 200, body: { status: "pending_accounts" } };
    return { status: 400, body: { status: "rejected" } };
  }
  return { status: 200, body: { status: String(data) } };
}

function rpcFields(d: ParsedBankSms) {
  return {
    p_bank_label: d.bank_label,
    p_operation_kind: d.operation_kind,
    p_amount: d.amount,
    p_currency: d.currency,
    p_occurred_at: d.occurred_at ?? new Date().toISOString(),
    p_merchant_or_ref: d.merchant_or_ref,
  };
}

// ---------------------------------------------------------------------------
// Préférences et jeton (personne connectée)
// ---------------------------------------------------------------------------
/** Crée la ligne de préférences si besoin (ON CONFLICT DO NOTHING : user_id n'est jamais réécrit). */
async function ensureSettingsRow(supabase: SupabaseClient, userId: string) {
  return supabase.from("bank_sync_settings").upsert({ user_id: userId }, { onConflict: "user_id", ignoreDuplicates: true });
}

export async function saveBankSettings(
  supabase: SupabaseClient,
  userId: string,
  input: Record<string, unknown>,
  t: Dict,
): Promise<BankResult> {
  const parsed = bankSettingsSchema(t.errors).safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const { enabled, mode, default_bank_account_id, cash_account_id } = parsed.data;
  const created = await ensureSettingsRow(supabase, userId);
  if (created.error) return { error: t.errors.saveFailed };
  const { error } = await supabase
    .from("bank_sync_settings")
    .update({
      enabled,
      auto_apply: mode === "auto",
      default_bank_account_id: default_bank_account_id ?? null,
      cash_account_id: cash_account_id ?? null,
    })
    .eq("user_id", userId);
  if (error) return error.code === "23503" ? { error: t.errors.accountNotFound } : { error: t.errors.saveFailed };
  return { notice: enabled ? t.bank.savedOn : t.bank.savedOff };
}

/** Nouveau jeton : l'ancien cesse aussitôt de fonctionner. Affiché une seule fois. */
export async function issueBankToken(supabase: SupabaseClient, userId: string, t: Dict): Promise<BankResult> {
  const { token, hash } = newBankToken();
  const created = await ensureSettingsRow(supabase, userId);
  if (created.error) return { error: t.errors.saveFailed };
  const { error } = await supabase
    .from("bank_sync_settings")
    .update({ webhook_token_hash: hash, token_created_at: new Date().toISOString() })
    .eq("user_id", userId);
  if (error) return { error: t.errors.saveFailed };
  return { token, notice: t.bank.tokenCreated };
}

export async function revokeBankToken(supabase: SupabaseClient, userId: string, t: Dict): Promise<BankResult> {
  const { error } = await supabase
    .from("bank_sync_settings")
    .update({ webhook_token_hash: null, token_created_at: null })
    .eq("user_id", userId);
  if (error) return { error: t.errors.saveFailed };
  return { notice: t.bank.tokenRevoked };
}

// ---------------------------------------------------------------------------
// Boîte « À confirmer »
// ---------------------------------------------------------------------------
const UUID_RE = /^[0-9a-f-]{36}$/i;

export async function applyBankNotification(supabase: SupabaseClient, id: unknown, t: Dict): Promise<BankResult> {
  if (typeof id !== "string" || !UUID_RE.test(id)) return { error: t.errors.bankNotificationNotFound };
  const { data, error } = await supabase.rpc("apply_bank_notification", { p_notification_id: id });
  if (error) return bankErrorMessage(error, t.errors);
  return { notice: data === "duplicate_ignored" ? t.bank.duplicateIgnored : t.bank.applied };
}

export async function dismissBankNotification(
  supabase: SupabaseClient,
  userId: string,
  id: unknown,
  t: Dict,
): Promise<BankResult> {
  if (typeof id !== "string" || !UUID_RE.test(id)) return { error: t.errors.bankNotificationNotFound };
  const { data, error } = await supabase
    .from("bank_notifications")
    .update({ status: "dismissed" })
    .eq("id", id)
    .eq("user_id", userId)
    .eq("status", "pending")
    .select("id");
  if (error) return { error: t.errors.saveFailed };
  if (!data?.length) return { error: t.errors.bankNotificationNotFound };
  return { notice: t.bank.dismissed };
}

/**
 * SMS collé dans la saisie rapide : analysé sur le serveur (le texte n'est pas
 * gardé), ajouté à la boîte puis appliqué aussitôt — la personne vient de le
 * confirmer en le collant. Même anti-doublon ± 48 h que les SMS reçus.
 */
export async function submitPastedSms(
  supabase: SupabaseClient,
  userId: string,
  text: unknown,
  t: Dict,
): Promise<BankResult> {
  const e = t.errors;
  if (typeof text !== "string" || !text.trim()) return { error: e.smsEmpty, field: "sms" };
  const parsed = parseBankSms(text);
  if (!parsed.ok) {
    const message = parsed.reason === "otp" ? e.smsOtp : parsed.reason === "no_amount" ? e.smsNoAmount : e.smsUnrecognized;
    return { error: message, field: "sms" };
  }

  const { data: settings } = await supabase
    .from("bank_sync_settings")
    .select("enabled, default_bank_account_id, cash_account_id")
    .eq("user_id", userId)
    .maybeSingle();
  if (!settings?.enabled) return { error: e.bankSyncDisabled, field: "sms" };

  const d = parsed.data;
  const { data: row, error } = await supabase
    .from("bank_notifications")
    .insert({
      user_id: userId,
      dedup_hash: smsFingerprint(text),
      bank_label: d.bank_label,
      operation_kind: d.operation_kind,
      amount: d.amount,
      currency: d.currency,
      occurred_at: d.occurred_at ?? new Date().toISOString(),
      merchant_or_ref: d.merchant_or_ref,
      account_id: settings.default_bank_account_id,
      target_account_id: d.operation_kind === "withdrawal" ? settings.cash_account_id : null,
    })
    .select("id")
    .single();
  if (error) return { ...bankErrorMessage(error, e), field: "sms" };
  const applied = await applyBankNotification(supabase, row.id, t);
  return applied.error ? { ...applied, field: applied.field ?? "sms" } : applied;
}
