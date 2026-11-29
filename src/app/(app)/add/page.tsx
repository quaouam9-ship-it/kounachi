import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { localDate } from "@/lib/format";
import { categoryName } from "@/lib/i18n/dict";
import { getDict } from "@/lib/i18n/server";
import { QuickAddForm } from "./quick-add-form";

export default async function AddPage({ searchParams }: { searchParams: Promise<{ offline?: string }> }) {
  const { supabase, user } = await requireUser();
  const t = await getDict();
  const { offline } = await searchParams;
  const since = localDate(-90);

  const [{ data: accounts }, { data: categories }, { data: recent }] = await Promise.all([
    supabase
      .from("accounts")
      .select("id, name, currency")
      .eq("user_id", user.id)
      .eq("archived", false)
      .order("created_at"),
    // Les catégories masquées ne sont plus proposées (elles restent sur les anciennes transactions).
    supabase.from("categories").select("id, name, kind, key").eq("user_id", user.id).eq("hidden", false),
    supabase
      .from("transactions")
      .select("account_id, category_id")
      .eq("user_id", user.id)
      .gte("occurred_on", since)
      .order("created_at", { ascending: false })
      .limit(500),
  ]);

  if (!accounts?.length) {
    return (
      <section className="card empty">
        <p>{t.dashboard.createAccountFirst}</p>
        <Link href="/dashboard" className="btn">{t.dashboard.addAccount}</Link>
      </section>
    );
  }

  // Catégories les plus utilisées d'abord : moins de choix à faire à chaque saisie.
  const usage = new Map<string, number>();
  for (const r of recent ?? []) if (r.category_id) usage.set(r.category_id, (usage.get(r.category_id) ?? 0) + 1);
  const sorted = (categories ?? [])
    .map((c) => ({ id: c.id, kind: c.kind as "income" | "expense", label: categoryName(t, c.name, c.key), uses: usage.get(c.id) ?? 0 }))
    .sort((a, b) => b.uses - a.uses || a.label.localeCompare(b.label));

  return (
    <QuickAddForm
      accounts={accounts}
      categories={sorted}
      defaultAccountId={recent?.[0]?.account_id ?? accounts[0].id}
      today={localDate()}
      processOffline={offline === "1"}
    />
  );
}
