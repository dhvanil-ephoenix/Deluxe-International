"use client";

import { useState, useEffect } from "react";
import { X, Edit, Shield, User, AlertCircle } from "lucide-react";
import { AdminUserResponse } from "@/app/api/admin/users/route";
import { AdminModalBackdrop } from "./AdminModalBackdrop";
import FilterDropdown from "./FilterDropdown";

type EditUserModalProps = {
  isOpen: boolean;
  user: AdminUserResponse | null;
  isCurrentUser?: boolean;
  onClose: () => void;
  onSuccess: () => void;
};

export function EditUserModal({ isOpen, user, isCurrentUser, onClose, onSuccess }: EditUserModalProps) {
  const [name, setName] = useState(user?.name || "");
  const [role, setRole] = useState<"admin" | "staff">(user?.role === "admin" ? "admin" : "staff");
  const [enabled, setEnabled] = useState(user?.enabled ?? true);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (user) {
      setName(user.name || "");
      setRole(user.role === "admin" ? "admin" : "staff");
      setEnabled(user.enabled ?? true);
      setError(null);
    }
  }, [user]);

  // Handle Escape key to close modal
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !loading) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, loading, onClose]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!user) return;
    setError(null);

    if (!name.trim()) {
      setError("Full name is required.");
      return;
    }

    if (isCurrentUser && !enabled) {
      setError("You cannot deactivate your own account.");
      return;
    }

    setLoading(true);

    try {
      const res = await fetch(`/api/admin/users/${user.uid}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          role,
          enabled,
        }),
      });

      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || `Error ${res.status}: Failed to update user.`);
      }

      onSuccess();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update user account.");
    } finally {
      setLoading(false);
    }
  }

  if (!isOpen || !user) return null;

  return (
    <AdminModalBackdrop
      isOpen={isOpen && Boolean(user)}
      onClose={onClose}
      align="center"
      disabled={loading}
      aria-labelledby="edit-user-modal-title"
    >
      <div className="relative w-full max-w-md rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden animate-in fade-in zoom-in-95 duration-150 max-h-[calc(100vh-2rem)] flex flex-col my-auto">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 bg-slate-50/70">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-50 text-[#3478F6]">
              <Edit className="h-5 w-5" />
            </div>
            <div>
              <h3 id="edit-user-modal-title" className="text-base font-bold text-[#142B4A]">Edit User</h3>
              <p className="text-xs text-slate-500 font-mono">{user.email}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 transition"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {error && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 flex items-start gap-2 text-xs text-red-700">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-red-500" />
              <span>{error}</span>
            </div>
          )}

          {/* Full Name */}
          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-1.5">
              Full Name *
            </label>
            <div className="relative">
              <User className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#3478F6]/20 focus:border-[#3478F6] text-slate-800"
              />
            </div>
          </div>

          {/* Role */}
          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-1.5">
              Role
            </label>
            <div className="relative">
              <FilterDropdown
                value={role}
                onChange={(value) => setRole(value as "admin" | "staff")}
                options={[{ value: "staff", label: "Staff" }, { value: "admin", label: "Administrator" }]}
                includeAllOption={false}
                ariaLabel="Role"
                leadingIcon={<Shield className="h-4 w-4" />}
              />
              {user?.role === "manager" && (
                <p className="text-[10px] text-amber-600 mt-1">
                  This account currently has the legacy Manager role. Save to reassign to {role === "admin" ? "Administrator" : "Staff"}.
                </p>
              )}
            </div>
          </div>

          {/* Status */}
          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-1.5">
              Account Status
            </label>
            <FilterDropdown
              value={enabled ? "active" : "inactive"}
              onChange={(value) => setEnabled(value === "active")}
              options={[{ value: "active", label: "Active (Access Allowed)" }, ...(!isCurrentUser ? [{ value: "inactive", label: "Inactive (Access Blocked & Session Revoked)" }] : [])]}
              includeAllOption={false}
              ariaLabel="Account status"
              disabled={isCurrentUser}
            />
            <p className="text-[10px] text-slate-400 mt-1">
              {isCurrentUser
                ? "You cannot deactivate your own account."
                : "Deactivating revokes active refresh tokens immediately."}
            </p>
          </div>

          {/* Actions */}
          <div className="flex items-center justify-end gap-2.5 pt-4 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              disabled={loading}
              className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-lg transition"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading}
              className="px-5 py-2 text-xs font-semibold text-white bg-[#3478F6] hover:bg-[#2563eb] rounded-lg shadow-sm transition disabled:opacity-50"
            >
              {loading ? "Saving..." : "Save Changes"}
            </button>
          </div>
        </form>
      </div>
    </AdminModalBackdrop>
  );
}
