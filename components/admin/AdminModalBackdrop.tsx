"use client";

import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useScrollLock } from "@/lib/scroll-lock";

export type AdminModalBackdropProps = {
  isOpen: boolean;
  onClose: () => void;
  children: ReactNode;
  align?: "center" | "start";
  disabled?: boolean;
  className?: string;
  role?: string;
  "aria-modal"?: boolean | "true" | "false";
  "aria-labelledby"?: string;
};

/**
 * Shared modal backdrop for Deluxe Inventory admin modals using React Portal.
 *
 * Requirements satisfied:
 * 1. Mounts via createPortal directly into document.body to break out of nested parent stacking
 *    contexts (such as the <main> flex item and sticky header z-index trapping).
 * 2. Positioned at top: 0, bottom: 0, right: 0 to cover the ENTIRE main content area including
 *    the sticky header from y: 0 downward with zero unblurred top strip.
 * 3. Keeps the sidebar completely clear (overlay starts at left: var(--admin-sidebar-width, 16rem)
 *    on desktop, and left: 0 on mobile).
 * 4. Stacking order: Sidebar (z-50) > Modal Backdrop (z-40) > Sticky Header (z-30) > Main content (z-0).
 * 5. Modal dialog card rendered sharp, visible, and above backdrop dim/blur.
 */
export function AdminModalBackdrop({
  isOpen,
  onClose,
  children,
  align = "center",
  disabled = false,
  className = "",
  role = "dialog",
  "aria-modal": ariaModal = true,
  "aria-labelledby": ariaLabelledBy,
}: AdminModalBackdropProps) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  // Prevent background scrolling while modal is open (reference-counted release)
  useScrollLock(isOpen);

  // Handle Escape key to close modal
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !disabled) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose, disabled]);

  if (!isOpen) return null;

  const content = (
    <div
      role={role}
      aria-modal={ariaModal}
      aria-labelledby={ariaLabelledBy}
      className={`admin-modal-overlay z-40 flex justify-center p-2 sm:p-4 md:p-6 bg-primary/40 backdrop-blur-sm overflow-y-auto animate-in fade-in duration-200 ${
        align === "start" ? "items-start lg:py-6" : "items-center"
      } ${className}`}
      onClick={(e) => {
        if (e.target === e.currentTarget && !disabled) {
          onClose();
        }
      }}
    >
      {children}
    </div>
  );

  // Mount directly into document.body on client to break out of flex container and sticky header stacking context
  if (mounted && typeof document !== "undefined") {
    return createPortal(content, document.body);
  }

  return content;
}
