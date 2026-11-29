import type { z } from "zod";

/**
 * Première erreur de validation, avec le champ concerné : le formulaire
 * l'affiche sous ce champ (ActionForm + FieldError).
 */
export function invalid(error: z.ZodError): { error: string; field?: string } {
  const issue = error.issues[0];
  const key = issue?.path[0];
  return { error: issue?.message ?? "", field: typeof key === "string" ? key : undefined };
}
