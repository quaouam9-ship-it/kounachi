"use client";

import { useFormStatus } from "react-dom";
import { useI18n } from "@/components/i18n-provider";
import { IconSend } from "@/components/icons";

export function SubmitButton() {
  const { pending } = useFormStatus();
  const { t } = useI18n();
  return (
    <button type="submit" className="ai" disabled={pending}>
      {pending ? t.assistant.thinking : <><IconSend className="flip-rtl" /> {t.assistant.send}</>}
    </button>
  );
}

export function SuggestionButton({ text }: { text: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className="secondary" disabled={pending} style={{ fontSize: 13, padding: "8px 12px", borderRadius: 999 }}>
      {text}
    </button>
  );
}
