import { NextResponse, type NextRequest } from "next/server";
import { getUserOrNull } from "@/lib/auth";

export const dynamic = "force-dynamic";

const TABLES = [
  "profiles",
  "user_settings",
  "accounts",
  "categories",
  "transactions",
  "budgets",
  "goals",
  "darets",
  "daret_rounds",
  "debts",
  "ai_conversations",
  "ai_messages",
  "ai_requests",
] as const;

function csvCell(v: unknown) {
  const s = v == null ? "" : String(v);
  // Neutralise l'injection de formules dans Excel/LibreOffice.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

export async function GET(request: NextRequest) {
  const auth = await getUserOrNull();
  if (!auth) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  const { supabase, user } = auth;
  const format = request.nextUrl.searchParams.get("format") === "csv" ? "csv" : "json";
  const stamp = new Date().toISOString().slice(0, 10);
  const headers = { "Cache-Control": "private, no-store" };

  if (format === "csv") {
    const { data, error } = await supabase
      .from("transactions")
      .select("occurred_on, kind, amount, description, accounts(name), categories(name)")
      .eq("user_id", user.id)
      .order("occurred_on");
    if (error) return NextResponse.json({ error: "Export impossible" }, { status: 500 });
    const rows = [
      ["date", "type", "montant", "description", "compte", "categorie"],
      ...(data ?? []).map((t) => [
        t.occurred_on,
        t.kind,
        t.amount,
        t.description,
        (t.accounts as unknown as { name: string } | null)?.name,
        (t.categories as unknown as { name: string } | null)?.name,
      ]),
    ];
    const body = "﻿" + rows.map((r) => r.map(csvCell).join(";")).join("\r\n");
    return new NextResponse(body, {
      headers: {
        ...headers,
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="transactions-${stamp}.csv"`,
      },
    });
  }

  // Sauvegarde complète : uniquement les lignes de l'utilisateur (RLS + filtre).
  const backup: Record<string, unknown> = {
    format: "finance-ai-backup",
    version: 1,
    exported_at: new Date().toISOString(),
    user: { id: user.id, email: user.email },
  };
  for (const table of TABLES) {
    const { data, error } = await supabase.from(table).select("*").eq("user_id", user.id);
    if (error) return NextResponse.json({ error: "Export impossible" }, { status: 500 });
    backup[table] = data;
  }
  return new NextResponse(JSON.stringify(backup, null, 2), {
    headers: {
      ...headers,
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="kounachi-sauvegarde-${stamp}.json"`,
    },
  });
}
