import { LoginCard } from "@/components/auth/LoginCard";

export const metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string; next?: string }> }) {
  const sp = await searchParams;
  return <LoginCard error={sp.error} next={sp.next} />;
}
