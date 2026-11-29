"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { askAssistant, buildFinancialContext } from "@/lib/assistant";
import { getDict, getLang } from "@/lib/i18n/server";

const input = z.object({
  conversation_id: z.uuid().optional(),
  message: z.string().trim().min(1).max(4000),
});

export async function sendMessage(formData: FormData) {
  const { supabase, user } = await requireUser();
  const parsed = input.safeParse({
    conversation_id: formData.get("conversation_id") || undefined,
    message: formData.get("message"),
  });
  if (!parsed.success) redirect("/assistant?error=message");
  const { conversation_id, message } = parsed.data;

  const { data: settings } = await supabase
    .from("user_settings")
    .select("ai_enabled")
    .eq("user_id", user.id)
    .single();
  if (!settings?.ai_enabled) redirect("/settings?ai=off");

  // Plafond quotidien, imposé par un trigger en base AVANT tout appel à l'IA.
  const { error: quotaError } = await supabase.from("ai_requests").insert({ user_id: user.id });
  if (quotaError) {
    const back = conversation_id ? `c=${conversation_id}&` : "";
    redirect(
      `/assistant?${back}error=${quotaError.message.includes("ai_daily_limit_reached") ? "quota" : "service"}`,
    );
  }

  // Conversation existante : on vérifie qu'elle appartient bien à l'utilisateur
  // (la RLS renverrait de toute façon 0 ligne pour celle d'un autre).
  let convId = conversation_id;
  if (convId) {
    const { data } = await supabase
      .from("ai_conversations")
      .select("id")
      .eq("id", convId)
      .eq("user_id", user.id)
      .maybeSingle();
    if (!data) redirect("/assistant");
  } else {
    const { data, error } = await supabase
      .from("ai_conversations")
      .insert({ user_id: user.id, title: message.slice(0, 80) })
      .select("id")
      .single();
    if (error || !data) redirect("/assistant?error=service");
    convId = data.id as string;
  }

  const { error: insertError } = await supabase
    .from("ai_messages")
    .insert({ user_id: user.id, conversation_id: convId, role: "user", content: message });
  if (insertError) redirect(`/assistant?c=${convId}&error=service`);

  const { data: history } = await supabase
    .from("ai_messages")
    .select("role, content")
    .eq("conversation_id", convId)
    .eq("user_id", user.id)
    .order("created_at")
    .limit(40);

  const context = await buildFinancialContext(supabase, user.id, await getLang());
  let answer: string;
  try {
    answer = await askAssistant(
      (history ?? []) as { role: "user" | "assistant"; content: string }[],
      context,
    );
  } catch (e) {
    console.error("assistant error", e instanceof Error ? e.message : e);
    answer = (await getDict()).assistant.errorService;
  }

  await supabase
    .from("ai_messages")
    .insert({ user_id: user.id, conversation_id: convId, role: "assistant", content: answer });
  await supabase
    .from("ai_conversations")
    .update({ updated_at: new Date().toISOString() })
    .eq("id", convId)
    .eq("user_id", user.id);

  redirect(`/assistant?c=${convId}`);
}

export async function deleteConversation(formData: FormData) {
  const { supabase, user } = await requireUser();
  const id = z.uuid().safeParse(formData.get("id"));
  if (!id.success) redirect("/assistant");
  await supabase.from("ai_conversations").delete().eq("id", id.data).eq("user_id", user.id);
  // Suppression depuis la liste d'une autre conversation : on reste sur celle ouverte.
  const stay = z.uuid().safeParse(formData.get("stay"));
  redirect(stay.success && stay.data !== id.data ? `/assistant?c=${stay.data}` : "/assistant");
}
