"use client";

import { useEffect } from "react";
import { toLatinDigits } from "@/lib/digits";

/**
 * Pendant la frappe, les champs numériques (inputmode decimal / numeric)
 * reçoivent des chiffres latins même depuis un clavier arabe : la validation
 * du navigateur (pattern) et celle du serveur voient « 120 » et non « ١٢٠ ».
 * Écoute en phase de capture sur le document : la valeur est corrigée avant
 * que React ne la lise.
 */
export function DigitNormalizer() {
  useEffect(() => {
    const onInput = (event: Event) => {
      const el = event.target;
      if (!(el instanceof HTMLInputElement)) return;
      const mode = el.inputMode;
      if (mode !== "decimal" && mode !== "numeric") return;
      const next = toLatinDigits(el.value);
      if (next === el.value) return;
      const caret = el.selectionStart;
      const shift = el.value.length - next.length;
      el.value = next;
      if (caret != null) el.setSelectionRange(caret - shift, caret - shift);
    };
    document.addEventListener("input", onInput, true);
    return () => document.removeEventListener("input", onInput, true);
  }, []);
  return null;
}
