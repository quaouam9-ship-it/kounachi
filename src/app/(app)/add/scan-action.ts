"use server";

import { requireUser } from "@/lib/auth";
import { localDate } from "@/lib/format";
import { fmt } from "@/lib/i18n/dict";
import { getDict } from "@/lib/i18n/server";
import { RECEIPT_MEDIA_TYPES, checkExtraction, readReceipt, suggestAccount } from "@/lib/receipt";

const MAX_BYTES = 4 * 1024 * 1024;

export type ScanResult = {
  error?: string;
  reading?: {
    kind: "income" | "expense";
    amount: string;
    date: string;
    description: string;
    category_id: string | null;
    account_id: string;
    confidence: "high" | "medium" | "low";
    warnings: string[];
    blocking: boolean;
  };
};

/**
 * Lit une photo de ticket / facture / avis de virement et renvoie les champs
 * pré-remplis. Rien n'est enregistré ici : la personne vérifie puis valide.
 * La photo est lue sur notre serveur, n'est envoyée à personne, ni stockée.
 */
export async function scanReceipt(formData: FormData): Promise<ScanResult> {
  const { supabase, user } = await requireUser();
  const t = await getDict();
  const r = t.receipt;

  const photo = formData.get("photo");
  if (!(photo instanceof File) || !RECEIPT_MEDIA_TYPES.includes(photo.type as (typeof RECEIPT_MEDIA_TYPES)[number])) {
    return { error: r.badFile };
  }
  if (photo.size > MAX_BYTES) return { error: r.tooBig };

  const [{ data: categories }, { data: accounts }, { data: last }] = await Promise.all([
    supabase.from("categories").select("id, name, kind, key").eq("user_id", user.id).eq("hidden", false),
    supabase.from("accounts").select("id, type, currency").eq("user_id", user.id).eq("archived", false),
    supabase.from("transactions").select("account_id").eq("user_id", user.id).order("created_at", { ascending: false }).limit(1),
  ]);
  if (!accounts?.length) return { error: t.dashboard.createAccountFirst };

  let extraction;
  try {
    extraction = await readReceipt(
      Buffer.from(await photo.arrayBuffer()),
      (categories ?? []).map((c) => ({ name: c.name, kind: c.kind as "income" | "expense", key: c.key })),
    );
  } catch (e) {
    console.error("receipt scan failed:", e instanceof Error ? e.message : e);
    return { error: r.unreadable };
  }

  const today = localDate();
  const codes = checkExtraction(extraction, today);
  if (codes.includes("not_document")) return { error: r.warnings.not_document };

  const category = (categories ?? []).find((c) => c.name === extraction.category && c.kind === extraction.kind);
  const accountId = suggestAccount(extraction, accounts, last?.[0]?.account_id ?? accounts[0].id);
  const account = accounts.find((a) => a.id === accountId);
  const warnings = codes.map((code) => r.warnings[code]);
  if (extraction.currency && account && account.currency !== extraction.currency) {
    warnings.push(fmt(r.currencyMismatch, { currency: extraction.currency }));
  }
  const dateOk = !codes.includes("no_date") && !codes.includes("date_future");

  return {
    reading: {
      kind: extraction.kind,
      amount: extraction.total !== null && extraction.total > 0 ? extraction.total.toFixed(2).replace(".", ",") : "",
      date: dateOk && extraction.date ? extraction.date : today,
      description: (extraction.merchant ?? "").slice(0, 200),
      category_id: category?.id ?? null,
      account_id: accountId,
      confidence: extraction.confidence,
      warnings,
      blocking: codes.includes("no_total"),
    },
  };
}
