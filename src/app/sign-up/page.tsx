"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { getSupabaseClient, hasSupabaseEnv } from "@/lib/supabase";

export default function SignUpPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!hasSupabaseEnv()) {
      setError("Saknar Supabase-nycklar. Lägg till NEXT_PUBLIC_SUPABASE_URL och NEXT_PUBLIC_SUPABASE_ANON_KEY i .env.local");
      return;
    }
    setError(null);
    setLoading(true);
    const supabase = getSupabaseClient();
    const { error } = await supabase.auth.signUp({ email, password });
    setLoading(false);
    if (error) {
      setError(error.message);
      return;
    }
    router.push("/dashboard");
  }

  return (
    <div className="container-narrow py-16">
      <h1 className="h2-serif text-center">Skapa konto</h1>
      <form onSubmit={onSubmit} className="max-w-md mx-auto mt-8 space-y-4">
        <div>
          <label className="block text-sm muted mb-1" htmlFor="email">E-post</label>
          <input
            id="email"
            type="email"
            required
            autoComplete="email"
            className="w-full border border-neutral-300 rounded-md px-3 py-2"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>
        <div>
          <label className="block text-sm muted mb-1" htmlFor="password">Lösenord</label>
          <input
            id="password"
            type="password"
            required
            autoComplete="new-password"
            className="w-full border border-neutral-300 rounded-md px-3 py-2"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>
        {error && <p className="muted text-sm">{error}</p>}
        <div className="flex items-center gap-4 pt-2">
          <button type="submit" className="btn" disabled={loading}>
            {loading ? "Skapar…" : "Skapa konto"}
          </button>
          <Link href="/sign-in" className="hover:underline">Har du redan konto?</Link>
        </div>
      </form>
    </div>
  );
} 