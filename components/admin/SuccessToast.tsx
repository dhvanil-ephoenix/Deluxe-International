"use client";

import { useEffect, useState } from "react";
import { Check, X } from "lucide-react";

type SuccessToastProps = {
  message: string | null;
  onClose: () => void;
  duration?: number;
};

export function SuccessToast({ message, onClose, duration = 4500 }: SuccessToastProps) {
  const [isExiting, setIsExiting] = useState(false);

  useEffect(() => {
    setIsExiting(false);
    if (!message) return;

    const exitTimeoutId = window.setTimeout(() => setIsExiting(true), duration);
    const closeTimeoutId = window.setTimeout(onClose, duration + 180);
    return () => {
      window.clearTimeout(exitTimeoutId);
      window.clearTimeout(closeTimeoutId);
    };
  }, [message, duration, onClose]);

  if (!message) return null;

  const handleClose = () => {
    setIsExiting(true);
    window.setTimeout(onClose, 180);
  };

  return (
    <div
      role="status"
      aria-live="polite"
      className={`fixed right-4 top-4 z-50 flex w-[calc(100%-2rem)] max-w-md items-start gap-3 rounded-control border border-emerald-200 bg-emerald-50 p-3.5 text-xs text-emerald-800 shadow-lg animate-in fade-in slide-in-from-top-2 duration-200 ${isExiting ? "animate-out fade-out slide-out-to-right-2 duration-150" : ""}`}
    >
      <Check size={16} className="mt-0.5 shrink-0 text-emerald-600" aria-hidden="true" />
      <span className="min-w-0 flex-1 break-words leading-5">{message}</span>
      <button
        type="button"
        onClick={handleClose}
        aria-label="Dismiss success notification"
        className="shrink-0 rounded p-0.5 text-emerald-700 transition-colors hover:bg-emerald-100 hover:text-emerald-900 focus:outline-none focus:ring-2 focus:ring-emerald-300"
      >
        <X size={15} aria-hidden="true" />
      </button>
    </div>
  );
}
