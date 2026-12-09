"use client";

import { FormEvent, useEffect, useState } from "react";
import { signInWithEmailAndPassword } from "firebase/auth";
import { AlertCircle, Eye, EyeOff, LockKeyhole, Mail, ShieldCheck } from "lucide-react";
import { useRouter } from "next/navigation";
import { auth } from "@/lib/firebase-client";
import { publishAuthSyncEvent, subscribeToAuthSyncEvents } from "@/lib/auth-sync";

function getLoginMessage(error: unknown) {
  const code = error && typeof error === "object" && "code" in error ? (error as { code: string }).code : "";
  if (code === "auth/invalid-credential" || code === "auth/user-not-found" || code === "auth/wrong-password") {
    return "The email or password is incorrect.";
  }
  if (code === "auth/too-many-requests") return "Too many attempts. Please wait a moment and try again.";
  if (code === "auth/invalid-email") return "Enter a valid email address.";
  return "Unable to sign in right now. Please try again.";
}

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [checkingSession, setCheckingSession] = useState(true);
  const [message, setMessage] = useState("");

  useEffect(() => {
    let active = true;

    async function checkSession() {
      try {
        const response = await fetch("/api/auth/session", { cache: "no-store" });
        if (response.ok) {
          const session = (await response.json()) as { authenticated?: boolean };
          if (session.authenticated) {
            router.replace("/admin");
            router.refresh();
            return;
          }
        } else if (response.status !== 401 && response.status !== 403) {
          throw new Error("Unable to verify your existing session.");
        }

        if (active) setCheckingSession(false);
      } catch {
        if (active) {
          setMessage("Unable to verify your existing session. Please try again.");
          setCheckingSession(false);
        }
      }
    }

    const unsubscribe = subscribeToAuthSyncEvents((type) => {
      if (type === "login") void checkSession();
    });
    void checkSession();

    return () => {
      active = false;
      unsubscribe();
    };
  }, [router]);


  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage("");

    if (!email.trim() || !password) {
      setMessage("Enter your email and password to continue.");
      return;
    }

    setLoading(true);
    try {
      const credential = await signInWithEmailAndPassword(auth, email.trim(), password);
      const idToken = await credential.user.getIdToken();

      const response = await fetch("/api/auth/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idToken }),
      });

      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error || "This account is not authorized for the admin panel.");
      }

      publishAuthSyncEvent("login");
      router.replace("/admin");
      router.refresh();
    } catch (error) {
      setMessage(
        error instanceof Error && error.message.includes("not authorized")
          ? error.message
          : getLoginMessage(error)
      );
    } finally {
      setLoading(false);
    }
  }

  if (checkingSession) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-page px-4 py-8">
        <p role="status" className="text-sm text-muted">Checking your session...</p>
      </main>
    );
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-page px-4 py-8">
      <section className="grid w-full max-w-4xl overflow-hidden rounded-card border border-border bg-surface shadow-card md:grid-cols-[0.9fr_1.1fr]">
        {/* Left Brand Panel */}
        <div className="hidden bg-primary p-10 text-white md:flex md:flex-col md:justify-between">
          <div>
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-control bg-white text-sm font-black text-primary">
                DI
              </span>
              <span className="font-semibold tracking-wide">DELUXE INVENTORY</span>
            </div>
            <div className="mt-20">
              <p className="text-xs font-semibold uppercase tracking-wider text-blue-200">
                Admin workspace
              </p>
              <h1 className="mt-4 text-4xl font-bold leading-tight">
                Everything in one place.
              </h1>
              <p className="mt-4 max-w-xs text-sm leading-6 text-white/70">
                Manage hardware products, inventory ledger, and warehouse movements from a secure central workspace.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 text-xs text-white/60">
            <ShieldCheck size={16} className="text-[#8DB4FF]" /> Protected administrator access
          </div>
        </div>

        {/* Right Form Panel */}
        <div className="p-6 sm:p-10">
          <div className="mb-8 md:hidden">
            <div className="flex items-center gap-3">
              <span className="flex h-9 w-9 items-center justify-center rounded-control bg-primary text-xs font-black text-white">
                DI
              </span>
              <span className="font-semibold tracking-wide text-primary">DELUXE INVENTORY</span>
            </div>
          </div>

          <div className="mb-8">
            <p className="text-sm font-semibold text-accent">Welcome back</p>
            <h2 className="mt-2 text-3xl font-bold text-ink">Admin Login</h2>
            <p className="mt-2 text-sm text-muted">Sign in to access your inventory dashboard.</p>
          </div>

          <form className="space-y-5" onSubmit={handleSubmit} noValidate>
            <div>
              <label htmlFor="email" className="mb-2 block text-sm font-semibold text-ink">
                Email address
              </label>
              <div className="relative">
                <Mail size={17} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
                <input
                  id="email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  className="h-11 w-full rounded-control border border-border pl-10 pr-3 text-sm text-ink outline-none placeholder:text-muted focus:border-accent focus:ring-2 focus:ring-blue-100"
                  placeholder="admin@example.com"
                />
              </div>
            </div>

            <div>
              <label htmlFor="password" className="mb-2 block text-sm font-semibold text-ink">
                Password
              </label>
              <div className="relative">
                <LockKeyhole size={17} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
                <input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  className="h-11 w-full rounded-control border border-border pl-10 pr-11 text-sm text-ink outline-none placeholder:text-muted focus:border-accent focus:ring-2 focus:ring-blue-100"
                  placeholder="Enter your password"
                />
                <button
                  type="button"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1.5 text-muted hover:bg-surface-muted"
                >
                  {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </div>
            </div>

            {message && (
              <p
                role="alert"
                className="flex items-start gap-2 rounded-control bg-red-50 p-3 text-xs leading-5 text-red-700 border border-red-200"
              >
                <AlertCircle size={16} className="mt-0.5 shrink-0" />
                <span>{message}</span>
              </p>
            )}

            <button
              type="submit"
              disabled={loading}
              className="h-11 w-full rounded-control bg-primary text-sm font-semibold text-white transition hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-60"
            >
              {loading ? "Signing in..." : "Sign in securely"}
            </button>
          </form>

          <p className="mt-6 text-center text-xs text-muted">
            Authorized administrator access only
          </p>
        </div>
      </section>
    </main>
  );
}
