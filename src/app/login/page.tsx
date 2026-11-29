import { AuthShell } from "@/components/auth-shell";
import { LoginForm } from "./login-form";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ deleted?: string; error?: string }>;
}) {
  const params = await searchParams;
  const message = params.deleted ? "deleted" : params.error === "lien" ? "linkExpired" : undefined;
  return (
    <AuthShell>
      <LoginForm message={message} />
    </AuthShell>
  );
}
