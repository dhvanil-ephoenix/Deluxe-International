"use client";

import { useEffect, useState, useCallback } from "react";
import { Menu } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { AdminSidebar, type AdminUserSession } from "./AdminSidebar";

function getPageTitle(pathname: string): string {
  if (!pathname || pathname === "/admin") return "Dashboard";
  if (pathname.startsWith("/admin/products")) return "Products";
  if (pathname.startsWith("/admin/inventory")) return "Inventory";
  if (pathname.startsWith("/admin/import")) return "Import Data";
  if (pathname.startsWith("/admin/reports")) return "Reports";
  if (pathname.startsWith("/admin/users")) return "Users";
  if (pathname.startsWith("/admin/settings")) return "Settings";
  return "Overview";
}

export function AdminLayoutShell({
  children,
  user,
}: {
  children: React.ReactNode;
  user?: AdminUserSession | null;
}) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const pathname = usePathname();

  // Load saved sidebar state from localStorage on client mount
  useEffect(() => {
    try {
      const saved = localStorage.getItem("deluxe_sidebar_collapsed");
      if (saved === "true") {
        setCollapsed(true);
      }
    } catch {
      // Ignore if localStorage unavailable
    }
  }, []);

  const handleToggleCollapse = useCallback(() => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("deluxe_sidebar_collapsed", String(next));
      } catch {}
      return next;
    });
  }, []);

  // Synchronize CSS variable --admin-sidebar-width with collapsed state
  useEffect(() => {
    if (typeof document !== "undefined") {
      document.documentElement.style.setProperty(
        "--admin-sidebar-width",
        collapsed ? "5rem" : "16rem"
      );
    }
  }, [collapsed]);

  // Keyboard shortcut: Ctrl+B or Cmd+B to toggle sidebar collapse
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") {
        e.preventDefault();
        if (window.innerWidth < 1024) {
          setSidebarOpen((prev) => !prev);
        } else {
          handleToggleCollapse();
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [handleToggleCollapse]);

  const handleCloseSidebar = useCallback(() => {
    setSidebarOpen(false);
  }, []);

  const handleOpenSidebar = useCallback(() => {
    setSidebarOpen(true);
  }, []);

  const handleMenuButtonClick = useCallback(() => {
    if (typeof window !== "undefined" && window.innerWidth < 1024) {
      setSidebarOpen((prev) => !prev);
    } else {
      handleToggleCollapse();
    }
  }, [handleToggleCollapse]);

  // Automatically close sidebar when navigating to a new route on mobile
  useEffect(() => {
    setSidebarOpen(false);
  }, [pathname]);

  const pageTitle = getPageTitle(pathname);

  return (
    <div
      className="min-h-screen bg-page flex flex-col"
      style={
        {
          "--admin-sidebar-width": collapsed ? "5rem" : "16rem",
        } as React.CSSProperties
      }
    >
      <AdminSidebar
        open={sidebarOpen}
        onClose={handleCloseSidebar}
        collapsed={collapsed}
        onToggleCollapse={handleToggleCollapse}
        initialUser={user}
      />

      <div
        className={`flex flex-1 flex-col min-w-0 transition-all duration-300 ease-in-out ${
          collapsed ? "lg:pl-20" : "lg:pl-64"
        }`}
      >
        {/* Mobile Hamburger Button: Fixed floating button at top-left of mobile viewport without any background strip */}
        <button
          type="button"
          aria-label="Toggle navigation menu"
          onClick={handleMenuButtonClick}
          className="fixed top-3.5 left-3.5 z-30 flex h-9 w-9 items-center justify-center rounded-control border border-border bg-surface text-ink/80 hover:text-ink shadow-sm hover:bg-page active:scale-95 transition cursor-pointer lg:hidden"
        >
          <Menu size={19} />
        </button>

        {/* Main Content Area */}
        <main className="flex-1 p-3.5 sm:p-5 lg:p-8 pt-14 lg:pt-8 max-w-7xl w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}

