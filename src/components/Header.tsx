"use client";

import Link from "next/link";
import { useRouter, usePathname } from "next/navigation";
import { useAuth } from "@/hooks/useAuth";
import { tryGetSupabaseClient } from "@/lib/supabase";

export default function Header() {
  const router = useRouter();
  const pathname = usePathname();
  const { user } = useAuth();

  if (pathname?.startsWith("/dashboard")) return null;

  async function handleSignOut() {
    const supabase = tryGetSupabaseClient();
    if (supabase) {
      await supabase.auth.signOut();
    }
    router.push("/");
  }

  return (
    <header className="w-full">
      <div className="max-w-6xl mx-auto px-4 py-6 md:py-8 flex items-center justify-between">
        <Link href="/" className="font-serif tracking-tight text-2xl sm:text-3xl">
          Inzikt
        </Link>
        <nav className="flex items-center gap-4">
          {user ? (
            <>
              <Link href="/dashboard" className="hover:underline">
                Dashboard
              </Link>
              <button onClick={handleSignOut} className="btn">
                Logga ut
              </button>
            </>
          ) : (
            <>
              <Link href="/sign-in" className="hover:underline">
                Logga in
              </Link>
              <Link href="/sign-up" className="btn">
                Testa gratis
              </Link>
            </>
          )}
        </nav>
      </div>
    </header>
  );
} 