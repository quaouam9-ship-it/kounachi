"use client";

import { useFormStatus } from "react-dom";
import { IconSend } from "@/components/icons";

export function SubmitButton() {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className="ai" disabled={pending}>
      {pending ? "L'assistant réfléchit…" : <><IconSend /> Envoyer</>}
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
