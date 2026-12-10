"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { PublicUser } from "shared";
import { api } from "@/lib/api";

// Placeholder signed-in shell. The document library and chat land in later milestones.
export function AppHome() {
  const router = useRouter();
  const [user, setUser] = useState<PublicUser | null>(null);

  useEffect(() => {
    api<{ user: PublicUser }>("/auth/me")
      .then((r) => setUser(r.user))
      .catch(() => router.replace("/login"));
  }, [router]);

  async function signOut() {
    await api("/auth/logout", { method: "POST" });
    router.replace("/login");
    router.refresh();
  }

  return (
    <div className="flex flex-1 flex-col">
      <header className="flex items-center justify-between border-b border-zinc-200 px-4 py-3 sm:px-6 dark:border-zinc-800">
        <span className="text-sm font-semibold tracking-tight">DocChat</span>
        <div className="flex items-center gap-4 text-sm">
          <span className="hidden text-zinc-500 sm:inline">{user?.email}</span>
          <button onClick={signOut} className="font-medium text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100">
            Sign out
          </button>
        </div>
      </header>
      <main className="flex flex-1 items-center justify-center px-4 text-center">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Your documents</h1>
          <p className="mt-2 text-sm text-zinc-500">{user ? "Upload and chat are coming next." : "Loading…"}</p>
        </div>
      </main>
    </div>
  );
}
