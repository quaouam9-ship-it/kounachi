import { AuthShell } from "@/components/auth-shell";
import { LoginForm } from "./login-form";

const MESSAGES: Record<string, { text: string; kind: "notice" | "error" }> = {
  deleted: { text: "Votre compte et toutes vos données ont été supprimés.", kind: "notice" },
  lien: { text: "Ce lien est invalide ou a expiré. Demandez-en un nouveau.", kind: "error" },
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ deleted?: string; error?: string }>;
}) {
  const params = await searchParams;
  const key = params.deleted ? "deleted" : params.error === "lien" ? "lien" : undefined;
  return (
    <AuthShell>
      <LoginForm message={key ? MESSAGES[key] : undefined} />
    </AuthShell>
  );
}
