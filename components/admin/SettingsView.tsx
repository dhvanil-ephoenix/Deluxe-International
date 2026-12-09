"use client";

import { useEffect, useState } from "react";
import { Settings, AlertCircle } from "lucide-react";
import { readClientCache, refreshClientCache } from "@/lib/client-cache";
import { PageHeader } from "./PageHeader";

type UserSession = {
  authenticated: boolean;
  name?: string;
  role?: string;
  email?: string;
};

export function SettingsView() {
  const cachedSession = readClientCache<UserSession>("session:current");
  const [session, setSession] = useState<UserSession | null>(cachedSession?.value ?? null);
  const [loading, setLoading] = useState(!cachedSession);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    async function fetchSession() {
      try {
        if (cachedSession && !cachedSession.stale) {
          setSession(cachedSession.value);
          setLoading(false);
          return;
        }
        const data = await refreshClientCache("session:current", async () => {
          const res = await fetch("/api/auth/session");
          if (!res.ok) throw new Error("Unable to retrieve verified session details.");
          return res.json() as Promise<UserSession>;
        }, 60_000, 300_000);
        setSession(data);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load session.");
      } finally {
        setLoading(false);
      }
    }

    fetchSession();
  }, []);

  const formatRole = (role?: string) => {
    if (!role) return "—";
    return role.charAt(0).toUpperCase() + role.slice(1);
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <PageHeader eyebrow="SYSTEM CONFIGURATION" title="Settings" subtitle="Configure inventory preferences and system settings." icon={Settings} />

      {/* Signed-in account Card */}
      <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
        {/* Card Header */}
        <div className="p-5 sm:p-6 border-b border-slate-100 flex items-start gap-3.5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-[#3478F6]">
            <Settings className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-[#142B4A]">
              Signed-in account
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Read-only account details from the verified session.
            </p>
          </div>
        </div>

        {/* Card Body */}
        <div className="p-5 sm:p-6">
          {loading ? (
            <div className="space-y-4">
              <div className="flex items-center justify-between py-2 border-b border-slate-100">
                <div className="h-4 w-20 bg-slate-200 animate-pulse rounded" />
                <div className="h-4 w-32 bg-slate-200 animate-pulse rounded" />
              </div>
              <div className="flex items-center justify-between py-2">
                <div className="h-4 w-20 bg-slate-200 animate-pulse rounded" />
                <div className="h-4 w-24 bg-slate-200 animate-pulse rounded" />
              </div>
            </div>
          ) : error ? (
            <div className="rounded-lg bg-red-50 border border-red-200 p-4 flex items-center gap-2.5 text-xs text-red-700">
              <AlertCircle className="h-4 w-4 shrink-0 text-red-500" />
              <span>{error}</span>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 text-xs sm:text-sm">
              {/* Name Row */}
              <div className="flex items-center justify-between py-3.5 first:pt-0">
                <span className="font-semibold text-slate-600">Name</span>
                <span className="font-semibold text-[#142B4A]">
                  {session?.name || session?.email?.split("@")[0] || "—"}
                </span>
              </div>

              {/* Role Row */}
              <div className="flex items-center justify-between py-3.5 last:pb-0">
                <span className="font-semibold text-slate-600">Role</span>
                <span className="font-semibold text-[#142B4A]">
                  {formatRole(session?.role)}
                </span>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
