"use client";

import { useEffect, useState } from "react";
import { onAuthStateChanged, signOut } from "firebase/auth";
import {
  BarChart3,
  Boxes,
  ChevronLeft,
  ChevronRight,
  LayoutDashboard,
  LogOut,
  Package,
  Settings,
  Users,
  X,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { auth } from "@/lib/firebase-client";
import { publishAuthSyncEvent, subscribeToAuthSyncEvents } from "@/lib/auth-sync";
import { acquireScrollLock } from "@/lib/scroll-lock";
import { readClientCache, refreshClientCache } from "@/lib/client-cache";

const ADMIN_NAV_ITEMS = [
  { label: "Dashboard", href: "/admin", icon: LayoutDashboard },
  { label: "Products", href: "/admin/products", icon: Package },
  { label: "Inventory", href: "/admin/inventory", icon: Boxes },
  { label: "Reports", href: "/admin/reports", icon: BarChart3 },
  { label: "Users", href: "/admin/users", icon: Users },
  { label: "Settings", href: "/admin/settings", icon: Settings },
] as const;

export type AdminUserSession = {
  uid?: string;
  name?: string | null;
  role?: string | null;
  email?: string | null;
};

function formatUserName(name?: string | null, email?: string | null): string {
  if (typeof name === "string" && name.trim()) {
    return name.trim();
  }
  if (typeof email === "string" && email.trim()) {
    const handle = email.trim().split("@")[0]?.trim();
    if (handle) {
      return handle.charAt(0).toUpperCase() + handle.slice(1);
    }
  }
  return "Admin User";
}

function formatUserRole(role?: string | null): string {
  if (!role || !role.trim()) {
    return "Admin";
  }
  const cleaned = role.trim().toLowerCase();
  if (cleaned === "admin") return "Admin";
  if (cleaned === "manager") return "Manager";
  if (cleaned === "staff") return "Staff";

  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

type AdminSidebarProps = {
  open: boolean;
  onClose: () => void;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  initialUser?: AdminUserSession | null;
};

export function AdminSidebar({
  open,
  onClose,
  collapsed = false,
  onToggleCollapse,
  initialUser,
}: AdminSidebarProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [loggingOut, setLoggingOut] = useState(false);
  const [currentUser, setCurrentUser] = useState<AdminUserSession | null>(
    initialUser ?? null
  );

  useEffect(() => {
    if (initialUser) {
      setCurrentUser(initialUser);
    }
  }, [initialUser]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      if (!firebaseUser) {
        return;
      }

      try {
        const cached = readClientCache<{ authenticated?: boolean; uid?: string; name?: string; role?: string; email?: string }>("session:current");
        const data = cached && !cached.stale
          ? cached.value
          : await refreshClientCache("session:current", async () => {
              const res = await fetch("/api/auth/session");
              return res.ok ? res.json() : null;
            }, 60_000, 300_000);
        if (data?.authenticated) {
            setCurrentUser({
              uid: data.uid ?? firebaseUser.uid,
              name: data.name ?? firebaseUser.displayName,
              role: data.role,
              email: data.email ?? firebaseUser.email,
            });
            return;
        }
      } catch {
        // Fallback to client auth info if fetch fails
      }

      setCurrentUser((prev) => ({
        uid: firebaseUser.uid,
        name: prev?.name ?? firebaseUser.displayName,
        role: prev?.role ?? "staff",
        email: firebaseUser.email,
      }));
    });

    return () => unsubscribe();
  }, []);

  useEffect(() => subscribeToAuthSyncEvents((type) => {
    if (type !== "logout") return;

    void signOut(auth).catch((error: unknown) => {
      console.error("Firebase signOut error:", error);
    });
    router.replace("/login");
    router.refresh();
  }), [router]);

  // Prevent background scrolling on mobile when sidebar is open
  useEffect(() => {
    if (!open) return;
    const isMobile = typeof window !== "undefined" && window.innerWidth < 1024;
    if (!isMobile) return;

    const release = acquireScrollLock();
    return () => {
      release();
    };
  }, [open]);

  // Handle Escape key to close mobile sidebar
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  async function handleLogout() {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      const response = await fetch("/api/auth/logout", { method: "POST" });
      if (!response.ok) throw new Error("The server could not end the session.");
      try {
        await signOut(auth);
      } catch (err) {
        console.error("Firebase signOut error:", err);
      }
      publishAuthSyncEvent("logout");
      router.replace("/login");
      router.refresh();
    } catch (error) {
      console.error("Logout failed:", error);
    } finally {
      setLoggingOut(false);
    }
  }

  const displayName = formatUserName(currentUser?.name, currentUser?.email);
  const displayRole = formatUserRole(currentUser?.role);
  const isAdmin = currentUser?.role?.toLowerCase() === "admin";

  const visibleNavItems = ADMIN_NAV_ITEMS.filter((item) => {
    if (item.href === "/admin/users") {
      return isAdmin;
    }
    return true;
  });

  return (
    <>
      {/* Mobile Backdrop */}
      <div
        role="presentation"
        aria-hidden="true"
        onClick={onClose}
        className={`fixed inset-0 z-40 bg-primary/60 backdrop-blur-sm transition-opacity duration-300 lg:hidden ${open ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none"
          }`}
      />

      {/* Sidebar container - Responsive drawer on mobile, collapsible rail/docked on desktop */}
      <aside
        aria-label="Admin Navigation Sidebar"
        aria-modal={open ? "true" : undefined}
        className={`fixed inset-y-0 left-0 z-50 flex h-screen flex-col bg-primary text-white shadow-2xl transition-all duration-300 ease-in-out lg:max-w-none lg:shadow-none lg:translate-x-0 ${collapsed ? "lg:w-20" : "lg:w-64"
          } ${open
            ? "translate-x-0 w-64 max-w-[85vw]"
            : "-translate-x-full w-64 max-w-[85vw] lg:translate-x-0"
          }`}
      >
        {/* Brand header */}
        <div
          className={`flex h-16 items-center border-b border-white/10 shrink-0 transition-all ${collapsed ? "justify-center px-2" : "justify-between px-4 sm:px-5"
            }`}
        >
          <Link
            href="/admin"
            prefetch={false}
            className="flex items-center gap-2.5 font-semibold tracking-tight text-white focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none rounded-control group min-w-0"
            onClick={onClose}
            title={collapsed ? "Deluxe Inventory System" : undefined}
          >
            <div className="flex h-9 w-9 items-center justify-center rounded-control bg-accent text-white font-black text-sm shrink-0 shadow-sm transition-transform duration-200 group-hover:scale-105">
              DI
            </div>
            {!collapsed && (
              <div className="flex flex-col min-w-0 transition-opacity duration-200">
                <span className="text-sm font-bold leading-tight tracking-tight">DELUXE</span>
                <span className="text-[10px] font-medium tracking-wider text-white/60">
                  INVENTORY SYSTEM
                </span>
              </div>
            )}
          </Link>

          {/* Close button for mobile drawer */}
          <button
            type="button"
            aria-label="Close navigation sidebar"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-control p-1.5 text-white/70 hover:bg-white/10 hover:text-white active:scale-95 transition lg:hidden"
          >
            <X size={20} />
          </button>

          {/* Desktop collapse toggle button (visible when expanded) */}
          {!collapsed && onToggleCollapse && (
            <button
              type="button"
              aria-label="Collapse sidebar"
              title="Collapse sidebar (Ctrl+B)"
              onClick={onToggleCollapse}
              className="hidden lg:flex h-8 w-8 items-center justify-center rounded-control text-white/60 hover:bg-white/10 hover:text-white active:scale-95 transition"
            >
              <ChevronLeft size={18} />
            </button>
          )}
        </div>

        {/* Desktop expand button bar when collapsed */}
        {collapsed && onToggleCollapse && (
          <div className="hidden lg:flex justify-center pt-2">
            <button
              type="button"
              aria-label="Expand sidebar"
              title="Expand sidebar (Ctrl+B)"
              onClick={onToggleCollapse}
              className="flex h-8 w-8 items-center justify-center rounded-control text-white/60 hover:bg-white/10 hover:text-white active:scale-95 transition"
            >
              <ChevronRight size={18} />
            </button>
          </div>
        )}

        {/* Navigation list */}
        <nav
          className={`mt-3 flex-1 space-y-1.5 ${collapsed ? "px-2 lg:overflow-visible" : "px-3 overflow-y-auto"
            }`}
          aria-label="Admin Navigation"
        >
          {visibleNavItems.map((item) => {
            const Icon = item.icon;
            const isProductsRoute =
              pathname === "/admin/products" ||
              pathname?.startsWith("/admin/products/") ||
              pathname === "/admin/import" ||
              pathname?.startsWith("/admin/import/");

            const isActive =
              item.href === "/admin/products"
                ? isProductsRoute
                : item.href === "/admin"
                  ? pathname === "/admin"
                  : pathname === item.href || pathname?.startsWith(`${item.href}/`);

            return (
              <div key={item.href} className="relative group">
                <Link
                  href={item.href}
                  prefetch={false}
                  onClick={onClose}
                  className={`flex items-center rounded-control min-h-[44px] text-sm font-medium transition-all ${collapsed
                      ? "justify-center w-11 h-11 mx-auto px-0 py-0"
                      : "gap-3 px-3.5 py-2.5 w-full"
                    } ${isActive
                      ? "bg-white text-primary shadow-sm font-semibold"
                      : "text-white/75 hover:bg-white/10 hover:text-white active:bg-white/15"
                    }`}
                >
                  <Icon
                    size={19}
                    className={
                      isActive
                        ? "text-primary shrink-0"
                        : "text-white/60 group-hover:text-white shrink-0 transition-transform group-hover:scale-110"
                    }
                  />
                  {!collapsed && <span className="truncate">{item.label}</span>}
                </Link>

                {/* Floating tooltip on desktop when sidebar is collapsed */}
                {collapsed && (
                  <div
                    role="tooltip"
                    className="absolute left-[calc(100%+12px)] top-1/2 -translate-y-1/2 z-50 hidden rounded-control bg-ink/95 px-3 py-1.5 text-xs font-semibold text-white shadow-xl backdrop-blur-sm whitespace-nowrap lg:group-hover:flex items-center gap-2 pointer-events-none border border-white/10"
                  >
                    <span>{item.label}</span>
                    {isActive && (
                      <span className="flex h-1.5 w-1.5 rounded-full bg-accent" />
                    )}
                    <div className="absolute top-1/2 -left-1 -translate-y-1/2 border-y-4 border-y-transparent border-r-4 border-r-ink/95" />
                  </div>
                )}
              </div>
            );
          })}
        </nav>

        {/* Footer info & Logout */}
        <div
          className={`border-t border-white/10 pb-[max(1rem,env(safe-area-inset-bottom))] shrink-0 ${collapsed ? "p-2" : "p-3.5 sm:p-4"
            }`}
        >
          {collapsed ? (
            <div className="flex flex-col items-center gap-2.5 py-1">
              {/* User Avatar with tooltip */}
              <div className="relative group">
                <div
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white font-bold text-xs ring-1 ring-white/20 cursor-default"
                >
                  {displayName.charAt(0).toUpperCase()}
                </div>
                <div
                  role="tooltip"
                  className="absolute left-[calc(100%+12px)] top-1/2 -translate-y-1/2 z-50 hidden rounded-control bg-ink/95 px-3 py-2 text-xs text-white shadow-xl backdrop-blur-sm whitespace-nowrap lg:group-hover:block pointer-events-none border border-white/10"
                >
                  <div className="font-semibold text-white">{displayName}</div>
                  <div className="text-[10px] text-white/60 capitalize">{displayRole}</div>
                  <div className="absolute top-1/2 -left-1 -translate-y-1/2 border-y-4 border-y-transparent border-r-4 border-r-ink/95" />
                </div>
              </div>

              {/* Logout button with tooltip */}
              <div className="relative group">
                <button
                  type="button"
                  aria-label="Log out"
                  onClick={handleLogout}
                  disabled={loggingOut}
                  className="flex h-9 w-9 items-center justify-center rounded-control text-white/70 hover:bg-white/10 hover:text-white active:scale-95 transition-colors disabled:opacity-50"
                >
                  <LogOut size={16} />
                </button>
                <div
                  role="tooltip"
                  className="absolute left-[calc(100%+12px)] top-1/2 -translate-y-1/2 z-50 hidden rounded-control bg-ink/95 px-3 py-1.5 text-xs font-semibold text-white shadow-xl backdrop-blur-sm whitespace-nowrap lg:group-hover:block pointer-events-none border border-white/10"
                >
                  <span>Sign out</span>
                  <div className="absolute top-1/2 -left-1 -translate-y-1/2 border-y-4 border-y-transparent border-r-4 border-r-ink/95" />
                </div>
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-between rounded-control bg-white/5 border border-white/10 px-3 py-2 text-xs text-white/70">
              <div className="flex items-center gap-2.5 min-w-0 flex-1 mr-2">
                <div className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-white font-bold text-xs shrink-0 ring-1 ring-white/20">
                  {displayName.charAt(0).toUpperCase()}
                </div>
                <div className="min-w-0 flex-1">
                  <span className="block font-semibold text-white/90 truncate" title={displayName}>
                    {displayName}
                  </span>
                  <span className="text-[11px] text-white/50 truncate block capitalize" title={displayRole}>
                    {displayRole}
                  </span>
                </div>
              </div>
              <button
                type="button"
                aria-label="Log out"
                onClick={handleLogout}
                disabled={loggingOut}
                title="Sign out"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-control text-white/70 hover:bg-white/10 hover:text-white active:scale-95 transition-colors disabled:opacity-50"
              >
                <LogOut size={16} />
              </button>
            </div>
          )}
        </div>
      </aside>
    </>
  );
}
