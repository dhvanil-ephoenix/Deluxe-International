"use client";

import { useEffect } from "react";

let activeLockCount = 0;
let savedBodyOverflow: string | null = null;
let savedHtmlOverflow: string | null = null;

/**
 * Acquire a scroll lock. Increments the global lock counter and sets overflow: hidden.
 * Returns an idempotent release function that decrements the lock counter.
 * When the counter drops to 0, original overflow styles are restored.
 */
export function acquireScrollLock(): () => void {
  if (typeof document === "undefined") {
    return () => {};
  }

  // First lock: snapshot previous styles (if they were not already 'hidden')
  if (activeLockCount === 0) {
    const currentBodyOverflow = document.body.style.overflow;
    const currentHtmlOverflow = document.documentElement.style.overflow;

    savedBodyOverflow = currentBodyOverflow !== "hidden" ? currentBodyOverflow : "";
    savedHtmlOverflow = currentHtmlOverflow !== "hidden" ? currentHtmlOverflow : "";

    document.body.style.overflow = "hidden";
    document.documentElement.style.overflow = "hidden";
  }

  activeLockCount++;
  let released = false;

  return () => {
    if (released) return;
    released = true;
    activeLockCount = Math.max(0, activeLockCount - 1);

    // When all locks are released, restore original styles
    if (activeLockCount === 0) {
      if (savedBodyOverflow) {
        document.body.style.overflow = savedBodyOverflow;
      } else {
        document.body.style.removeProperty("overflow");
      }

      if (savedHtmlOverflow) {
        document.documentElement.style.overflow = savedHtmlOverflow;
      } else {
        document.documentElement.style.removeProperty("overflow");
      }

      savedBodyOverflow = null;
      savedHtmlOverflow = null;
    }
  };
}

/**
 * React hook to lock scroll when `locked` is true and automatically release on unmount or when `locked` becomes false.
 */
export function useScrollLock(locked: boolean): void {
  useEffect(() => {
    if (!locked) return;
    const release = acquireScrollLock();
    return () => {
      release();
    };
  }, [locked]);
}

