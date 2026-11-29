"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { localeForLang, setLangCookie } from "@/lib/i18n/server";

/** Change la langue de l'interface (cookie de l'appareil + préférence du compte si connecté). */
export async function setLanguage(formData: FormData) {
  const lang = formData.get("lang") === "ar" ? "ar" : "fr";
  await setLangCookie(lang);

  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (data.user) {
    // RLS : ne peut modifier que ses propres paramètres.
    await supabase.from("user_settings").update({ locale: localeForLang(lang) }).eq("user_id", data.user.id);
  }
  revalidatePath("/", "layout");
}
