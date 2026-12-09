"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { onAuthStateChanged } from "firebase/auth";
import { auth } from "@/lib/firebase-client";
import {
  Users,
  UserPlus,
  UserCheck,
  UserX,
  Search,
  Filter,
  RefreshCw,
  Edit2,
  ShieldAlert,
  ShieldCheck,
  Shield,
  AlertCircle,
  Clock,
  Trash2,
  FilterX,
} from "lucide-react";
import { AdminUserResponse } from "@/app/api/admin/users/route";
import { AddUserModal } from "./AddUserModal";
import { EditUserModal } from "./EditUserModal";
import { NumberedPagination } from "./NumberedPagination";
import { AdminModalBackdrop } from "./AdminModalBackdrop";
import { readClientCache, refreshClientCache, readPageState, writePageState } from "@/lib/client-cache";
import { invalidateClientCache } from "@/lib/client-cache";
import { PageHeader } from "./PageHeader";
import FilterDropdown, { getFilterDropdownWidthStyle } from "./FilterDropdown";

export function UsersView() {
  const savedState = readPageState<{ searchTerm: string; roleFilter: string; statusFilter: string; pageSize: number; pageIndex: number; cursorHistory: (string | null)[] }>("users:state");
  const [users, setUsers] = useState<AdminUserResponse[]>([]);
  const [currentUserId, setCurrentUserId] = useState<string | null>(() => auth.currentUser?.uid || null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Summary counts
  const [summary, setSummary] = useState({ total: 0, active: 0, inactive: 0 });

  // Filters
  const [searchTerm, setSearchTerm] = useState(savedState?.searchTerm ?? "");
  const [debouncedSearchTerm, setDebouncedSearchTerm] = useState(savedState?.searchTerm ?? "");
  const requestIdRef = useRef(0);
  const [roleFilter, setRoleFilter] = useState(savedState?.roleFilter ?? "all");
  const [statusFilter, setStatusFilter] = useState(savedState?.statusFilter ?? "all");
  const hasActiveFilters = Boolean(searchTerm.trim() || roleFilter !== "all" || statusFilter !== "all");

  // Cursor pagination (10, 20, 50 records per page)
  const [pageSize, setPageSize] = useState(savedState?.pageSize ?? 10);
  const [cursorHistory, setCursorHistory] = useState<(string | null)[]>(savedState?.cursorHistory ?? [null]);
  const [pageIndex, setPageIndex] = useState(savedState?.pageIndex ?? 0);
  const [hasNextPage, setHasNextPage] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);

  // Modals
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<AdminUserResponse | null>(null);

  // Deactivate confirmation
  const [confirmUser, setConfirmUser] = useState<{
    user: AdminUserResponse;
    nextEnabled: boolean;
  } | null>(null);
  // Delete confirmation
  const [deleteConfirmUser, setDeleteConfirmUser] = useState<AdminUserResponse | null>(null);
  const [actionLoading, setActionLoading] = useState(false);

  // Synchronize authenticated user's stable ID
  useEffect(() => {
    if (auth.currentUser?.uid) {
      setCurrentUserId(auth.currentUser.uid);
    }
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      if (user?.uid) {
        setCurrentUserId(user.uid);
      }
    });

    const sessionCache = readClientCache<{ uid?: string }>("session:current");
    const sessionRequest = sessionCache && !sessionCache.stale
      ? Promise.resolve(sessionCache.value)
      : refreshClientCache("session:current", async () => {
        const res = await fetch("/api/auth/session");
        return res.ok ? res.json() : null;
      }, 60_000, 300_000);
    sessionRequest
      .then((data) => {
        if (data?.uid) {
          setCurrentUserId(data.uid);
        }
      })
      .catch(() => { });

    return () => unsubscribe();
  }, []);

  const currentCursor = cursorHistory[pageIndex] || null;

  const loadUsers = useCallback(
    async (cursor: string | null, overrideLimit?: number) => {
      const requestId = ++requestIdRef.current;
      setError(null);

      try {
        const limitToUse = overrideLimit ?? pageSize;
        const params = new URLSearchParams();
        params.set("limit", String(limitToUse));
        if (cursor) params.set("cursor", cursor);
        if (roleFilter !== "all") params.set("role", roleFilter);
        if (statusFilter !== "all") params.set("status", statusFilter);
        if (debouncedSearchTerm.trim()) params.set("search", debouncedSearchTerm.trim());

        const cacheKey = `users:page:${params.toString()}`;
        const cached = readClientCache<{ users?: AdminUserResponse[]; currentUserId?: string; hasNextPage?: boolean; nextCursor?: string | null; summary?: { total: number; active: number; inactive: number } }>(cacheKey);
        if (cached) {
          setUsers(cached.value.users || []);
          setHasNextPage(Boolean(cached.value.hasNextPage));
          setNextCursor(cached.value.nextCursor || null);
          if (cached.value.summary) setSummary(cached.value.summary);
          setLoading(false);
          if (!cached.stale) return;
        } else {
          setLoading(true);
        }
        const data = await refreshClientCache(cacheKey, async () => {
          const res = await fetch(`/api/admin/users?${params.toString()}`);
          if (!res.ok) {
            const body = await res.json().catch(() => ({}));
            throw new Error(body.error || `Error ${res.status}: Failed to load users.`);
          }
          return res.json();
        }, 30_000, 90_000);
        if (requestId !== requestIdRef.current) return;
        setUsers(data.users || []);
        if (data.currentUserId) {
          setCurrentUserId((prev) => prev || data.currentUserId);
        }
        setHasNextPage(Boolean(data.hasNextPage));
        setNextCursor(data.nextCursor || null);
        if (data.summary) {
          setSummary(data.summary);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load user directory.");
      } finally {
        if (requestId === requestIdRef.current) setLoading(false);
      }
    },
    [roleFilter, statusFilter, debouncedSearchTerm, pageSize]
  );

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearchTerm(searchTerm), 300);
    return () => window.clearTimeout(timer);
  }, [searchTerm]);

  // Reset pagination when filters change
  useEffect(() => {
    setCursorHistory([null]);
    setPageIndex(0);
    loadUsers(null);
  }, [roleFilter, statusFilter, debouncedSearchTerm, loadUsers]);
  useEffect(() => {
    writePageState("users:state", { searchTerm, roleFilter, statusFilter, pageSize, pageIndex, cursorHistory });
  }, [searchTerm, roleFilter, statusFilter, pageSize, pageIndex, cursorHistory]);

  const handleSelectPage = async (targetPage: number) => {
    const targetIdx = targetPage - 1;
    if (targetIdx === pageIndex || targetIdx < 0 || loading) return;

    const targetCursor = cursorHistory[targetIdx];
    if (targetIdx === 0 || targetCursor !== undefined) {
      setPageIndex(targetIdx);
      loadUsers(targetCursor);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      let currentKnownIdx = cursorHistory.length - 1;
      let activeCursor = cursorHistory[currentKnownIdx];
      const updatedHistory = [...cursorHistory];

      while (currentKnownIdx < targetIdx) {
        const params = new URLSearchParams();
        params.set("limit", String(pageSize));
        if (activeCursor) params.set("cursor", activeCursor);
        if (roleFilter !== "all") params.set("role", roleFilter);
        if (statusFilter !== "all") params.set("status", statusFilter);
        if (debouncedSearchTerm.trim()) params.set("search", debouncedSearchTerm.trim());

        const cacheKey = `users:page:${params.toString()}`;
        const data = await refreshClientCache(cacheKey, async () => {
          const res = await fetch(`/api/admin/users?${params.toString()}`);
          if (!res.ok) {
            const body = await res.json().catch(() => ({}));
            throw new Error(body.error || `HTTP ${res.status}: Failed resolving page ${currentKnownIdx + 2}.`);
          }
          return res.json();
        }, 30_000, 90_000);
        const nextDocCursor = data.nextCursor || null;
        currentKnownIdx++;
        updatedHistory[currentKnownIdx] = nextDocCursor;
        activeCursor = nextDocCursor;

        if (!data.hasNextPage && currentKnownIdx < targetIdx) {
          break;
        }
      }

      setCursorHistory(updatedHistory);
      const actualTargetIdx = Math.min(targetIdx, currentKnownIdx);
      setPageIndex(actualTargetIdx);
      loadUsers(updatedHistory[actualTargetIdx]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to navigate to target page.");
      setLoading(false);
    }
  };

  function handleNext() {
    if (!hasNextPage || !nextCursor || loading) return;
    const nextIdx = pageIndex + 1;
    const newHistory = [...cursorHistory];
    newHistory[nextIdx] = nextCursor;
    setCursorHistory(newHistory);
    setPageIndex(nextIdx);
    loadUsers(nextCursor);
  }

  function handlePrev() {
    if (pageIndex === 0 || loading) return;
    const prevIdx = pageIndex - 1;
    const prevCursor = cursorHistory[prevIdx] || null;
    setPageIndex(prevIdx);
    loadUsers(prevCursor);
  }

  function handlePageSizeChange(newPageSize: number) {
    if (newPageSize === pageSize) return;
    setPageSize(newPageSize);
    setCursorHistory([null]);
    setPageIndex(0);
    loadUsers(null, newPageSize);
  }

  function handleClearFilters() {
    setSearchTerm("");
    setDebouncedSearchTerm("");
    setRoleFilter("all");
    setStatusFilter("all");
    setCursorHistory([null]);
    setPageIndex(0);
  }

  async function handleToggleStatus() {
    if (!confirmUser || actionLoading) return;
    if (currentUserId && confirmUser.user.uid === currentUserId && !confirmUser.nextEnabled) {
      alert("You cannot deactivate your own account.");
      setConfirmUser(null);
      return;
    }
    setActionLoading(true);

    try {
      const res = await fetch(`/api/admin/users/${confirmUser.user.uid}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: confirmUser.nextEnabled }),
      });

      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || "Failed to update user status.");
      }

      setConfirmUser(null);
      invalidateClientCache("users:");
      loadUsers(currentCursor);
    } catch (err) {
      alert(err instanceof Error ? err.message : "Failed to update user status.");
    } finally {
      setActionLoading(false);
    }
  }

  async function handleDeleteUser() {
    if (!deleteConfirmUser || actionLoading) return;
    if (currentUserId && deleteConfirmUser.uid === currentUserId) {
      alert("You cannot delete your own account.");
      setDeleteConfirmUser(null);
      invalidateClientCache("users:");
      return;
    }
    setActionLoading(true);

    try {
      const res = await fetch(`/api/admin/users/${deleteConfirmUser.uid}`, {
        method: "DELETE",
      });

      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || "Failed to delete user account.");
      }

      setDeleteConfirmUser(null);
      loadUsers(currentCursor);
    } catch (err) {
      alert(err instanceof Error ? err.message : "Failed to delete user account.");
    } finally {
      setActionLoading(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="TEAM MANAGEMENT" title="Users" subtitle="Manage team members and access permissions." icon={Users} actions={<div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => loadUsers(currentCursor)}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-50 transition shadow-sm"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            <span className="hidden sm:inline">Refresh</span>
          </button>

          <button
            type="button"
            onClick={() => setIsAddOpen(true)}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-semibold rounded-lg bg-[#3478F6] text-white hover:bg-[#2563eb] shadow-sm transition"
          >
            <UserPlus className="w-4 h-4" />
            <span>Add User</span>
          </button>
        </div>} />

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
              Total Accounts
            </p>
            <p className="text-2xl font-black text-[#142B4A] mt-1 tabular-nums">
              {summary.total}
            </p>
          </div>
          <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-blue-50 text-[#3478F6]">
            <Users className="h-5 w-5" />
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
              Active Users
            </p>
            <p className="text-2xl font-black text-emerald-600 mt-1 tabular-nums">
              {summary.active}
            </p>
          </div>
          <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600">
            <UserCheck className="h-5 w-5" />
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
              Deactivated
            </p>
            <p className="text-2xl font-black text-slate-400 mt-1 tabular-nums">
              {summary.inactive}
            </p>
          </div>
          <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-slate-100 text-slate-500">
            <UserX className="h-5 w-5" />
          </div>
        </div>
      </div>

      {/* Users Table Card */}
      <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
        {/* Filters */}
        <div className="p-4 sm:p-5 border-b border-slate-100 bg-slate-50/50">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:flex lg:flex-wrap lg:items-center">
            {/* Search */}
            <div className="relative lg:flex-1 lg:min-w-[280px] lg:max-w-[320px]">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                placeholder="Search by name or email..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="h-9 w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 text-xs text-slate-800 focus:outline-none focus:ring-1 focus:ring-[#3478F6]"
              />
            </div>

            {/* Role Filter */}
            <div
              className="relative w-full transition-[width] duration-150 lg:w-[123px] lg:[width:var(--filter-dropdown-width,123px)] [&>div>button]:!h-9"
              style={getFilterDropdownWidthStyle(123, "Role", roleFilter !== "all" ? (roleFilter === "admin" ? "Administrator" : "Staff") : "")}
            >
              <FilterDropdown
                value={roleFilter}
                onChange={setRoleFilter}
                options={[
                  { value: "admin", label: "Administrator" },
                  { value: "staff", label: "Staff" },
                ]}
                allLabel="All Roles"
                allValue="all"
                selectedPrefix="Role"
                allowSelectedOverflow
                ariaLabel="Filter by role"
                leadingIcon={<Shield className="h-4 w-4" />}
              />
            </div>

            {/* Status Filter */}
            <div
              className="relative w-full transition-[width] duration-150 lg:w-[140px] lg:[width:var(--filter-dropdown-width,140px)] [&>div>button]:!h-9"
              style={getFilterDropdownWidthStyle(140, "Status", statusFilter !== "all" ? (statusFilter === "active" ? "Active Only" : "Inactive Only") : "")}
            >
              <FilterDropdown
                value={statusFilter}
                onChange={setStatusFilter}
                options={[
                  { value: "active", label: "Active Only" },
                  { value: "inactive", label: "Inactive Only" },
                ]}
                allLabel="All Statuses"
                allValue="all"
                selectedPrefix="Status"
                allowSelectedOverflow
                ariaLabel="Filter by status"
                leadingIcon={<Filter className="h-4 w-4" />}
              />
            </div>

            {hasActiveFilters && (
              <div className="flex items-center justify-start gap-2">
                <button
                  type="button"
                  onClick={handleClearFilters}
                  className="inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-600 transition hover:bg-slate-50 hover:text-[#142B4A]"
                >
                  <FilterX className="h-3.5 w-3.5" />
                  <span>Clear Filters</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Content */}
        {loading ? (
          <div className="p-6 space-y-3">
            {Array.from({ length: 5 }).map((_, i) => (
              <div
                key={i}
                className="h-12 w-full animate-pulse rounded-lg bg-slate-100"
              />
            ))}
          </div>
        ) : error ? (
          <div className="p-8 text-center bg-red-50/40">
            <AlertCircle className="h-8 w-8 text-red-500 mx-auto mb-2" />
            <p className="text-sm font-semibold text-red-800">{error}</p>
            <button
              type="button"
              onClick={() => loadUsers(currentCursor)}
              className="mt-3 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-red-700 bg-white border border-red-300 rounded-lg hover:bg-red-50 transition shadow-sm"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Retry
            </button>
          </div>
        ) : users.length === 0 ? (
          <div className="py-16 text-center text-slate-500">
            <Users className="h-12 w-12 text-slate-300 mx-auto mb-3" />
            <p className="text-sm font-semibold text-slate-700">No users found</p>
            <p className="text-xs text-slate-500 max-w-sm mx-auto mt-1">
              {searchTerm || roleFilter !== "all" || statusFilter !== "all"
                ? "No users match your selected filters."
                : "No users configured yet. Click Add User to create the first authenticated staff member."}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/75 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  <th className="px-4 py-3">Name</th>
                  <th className="px-4 py-3">Email Address</th>
                  <th className="px-4 py-3">Role</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Created At</th>
                  <th className="px-4 py-3">Last Login</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-700">
                {users.map((u) => {
                  const isCurrentUser = Boolean(currentUserId && u.uid === currentUserId);
                  const roleBadgeClass =
                    u.role === "admin"
                      ? "bg-purple-50 text-purple-700 border-purple-200"
                      : u.role === "manager"
                        ? "bg-amber-50 text-amber-700 border-amber-200"
                        : "bg-slate-100 text-slate-700 border-slate-200";

                  const createdFormatted = u.createdAt
                    ? new Date(u.createdAt).toLocaleDateString("en-US", {
                      month: "short",
                      day: "numeric",
                      year: "numeric",
                    })
                    : "—";

                  const lastLoginFormatted = u.lastLogin
                    ? new Date(u.lastLogin).toLocaleDateString("en-US", {
                      month: "short",
                      day: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    })
                    : "Never";

                  return (
                    <tr
                      key={u.uid}
                      className="hover:bg-slate-50/70 transition-colors"
                    >
                      {/* Name */}
                      <td className="px-4 py-3 font-semibold text-[#142B4A]">
                        <div className="inline-flex items-center gap-1.5">
                          <span>{u.name}</span>
                          {isCurrentUser && (
                            <span className="px-1.5 py-0.5 text-[10px] font-semibold text-[#3478F6] bg-blue-50 border border-blue-200 rounded">
                              You
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Email */}
                      <td className="px-4 py-3 font-mono text-slate-600">
                        {u.email}
                      </td>

                      {/* Role */}
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border capitalize ${roleBadgeClass}`}
                        >
                          {u.role === "admin" ? (
                            <ShieldAlert className="h-3 w-3" />
                          ) : (
                            <ShieldCheck className="h-3 w-3" />
                          )}
                          <span>{u.role === "manager" ? "Manager (Legacy)" : u.role}</span>
                        </span>
                      </td>

                      {/* Status */}
                      <td className="px-4 py-3">
                        {u.enabled ? (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                            <span>Active</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-500 border border-slate-200">
                            <span className="h-1.5 w-1.5 rounded-full bg-slate-400" />
                            <span>Inactive</span>
                          </span>
                        )}
                      </td>

                      {/* Created At */}
                      <td className="px-4 py-3 text-slate-500 text-[11px]">
                        {createdFormatted}
                      </td>

                      {/* Last Login */}
                      <td className="px-4 py-3 text-slate-500 text-[11px]">
                        <span className="inline-flex items-center gap-1">
                          <Clock className="h-3 w-3 text-slate-400" />
                          <span>{lastLoginFormatted}</span>
                        </span>
                      </td>

                      {/* Actions */}
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        {!isCurrentUser ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => setEditingUser(u)}
                              className="p-1.5 text-slate-600 hover:text-[#3478F6] hover:bg-slate-100 rounded-md transition"
                              title="Edit User"
                            >
                              <Edit2 className="h-3.5 w-3.5" />
                            </button>

                            {u.enabled ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setConfirmUser({ user: u, nextEnabled: false })
                                }
                                className="px-2 py-1 text-[11px] font-semibold text-amber-700 hover:bg-amber-50 rounded border border-amber-200 transition"
                                title="Deactivate account"
                              >
                                Deactivate
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() =>
                                  setConfirmUser({ user: u, nextEnabled: true })
                                }
                                className="px-2 py-1 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-50 rounded border border-emerald-200 transition"
                                title="Reactivate account"
                              >
                                Activate
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => setDeleteConfirmUser(u)}
                              className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-md transition"
                              title="Delete user account"
                              aria-label={`Delete user ${u.name}`}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Numbered Pagination Bar */}
        {!loading && !error && users.length > 0 && (
          <NumberedPagination
            currentPage={pageIndex + 1}
            totalRecords={summary.total}
            itemsPerPage={pageSize}
            currentCount={users.length}
            hasNextPage={hasNextPage}
            hasPrevPage={pageIndex > 0}
            onPageChange={handleSelectPage}
            onNext={handleNext}
            onPrev={handlePrev}
            onPageSizeChange={handlePageSizeChange}
            pageSizeOptions={[10, 20, 50]}
            disabled={loading}
            itemLabel="users"
          />
        )}
      </div>

      {/* Add User Modal */}
      <AddUserModal
        isOpen={isAddOpen}
        onClose={() => setIsAddOpen(false)}
        onSuccess={() => { invalidateClientCache("users:"); loadUsers(currentCursor); }}
      />

      {/* Edit User Modal */}
      <EditUserModal
        isOpen={Boolean(editingUser)}
        user={editingUser}
        isCurrentUser={Boolean(currentUserId && editingUser?.uid === currentUserId)}
        onClose={() => setEditingUser(null)}
        onSuccess={() => { invalidateClientCache("users:"); loadUsers(currentCursor); }}
      />

      {/* Confirmation Dialog for Deactivate / Reactivate */}
      {confirmUser && (
        <AdminModalBackdrop
          isOpen={Boolean(confirmUser)}
          onClose={() => {
            if (!actionLoading) setConfirmUser(null);
          }}
          align="center"
          disabled={actionLoading}
          aria-labelledby="confirm-status-dialog-title"
        >
          <div className="relative w-full max-w-sm rounded-2xl bg-white shadow-2xl border border-slate-200 p-6 animate-in fade-in zoom-in-95 my-auto">
            <h3 id="confirm-status-dialog-title" className="text-base font-bold text-[#142B4A]">
              {confirmUser.nextEnabled ? "Reactivate User Account?" : "Deactivate User Account?"}
            </h3>
            <p className="text-xs text-slate-500 mt-2 leading-relaxed">
              {confirmUser.nextEnabled
                ? `Reactivating ${confirmUser.user.name} (${confirmUser.user.email}) will allow them to sign in and access the system.`
                : `Deactivating ${confirmUser.user.name} (${confirmUser.user.email}) will immediately revoke active login tokens and prevent future sign-ins.`}
            </p>

            <div className="flex items-center justify-end gap-2.5 mt-5">
              <button
                type="button"
                onClick={() => setConfirmUser(null)}
                disabled={actionLoading}
                className="px-3.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-lg transition"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleToggleStatus}
                disabled={actionLoading}
                className={`px-4 py-1.5 text-xs font-semibold text-white rounded-lg transition shadow-sm ${confirmUser.nextEnabled
                  ? "bg-emerald-600 hover:bg-emerald-700"
                  : "bg-red-600 hover:bg-red-700"
                  }`}
              >
                {actionLoading
                  ? "Updating..."
                  : confirmUser.nextEnabled
                    ? "Yes, Activate"
                    : "Yes, Deactivate"}
              </button>
            </div>
          </div>
        </AdminModalBackdrop>
      )}

      {/* Confirmation Dialog for Delete User */}
      {deleteConfirmUser && (
        <AdminModalBackdrop
          isOpen={Boolean(deleteConfirmUser)}
          onClose={() => {
            if (!actionLoading) setDeleteConfirmUser(null);
          }}
          align="center"
          disabled={actionLoading}
          aria-labelledby="delete-user-dialog-title"
        >
          <div className="relative w-full max-w-sm rounded-2xl bg-white shadow-2xl border border-slate-200 p-6 animate-in fade-in zoom-in-95 my-auto">
            <div className="flex h-11 w-11 items-center justify-center rounded-full bg-red-50 text-red-600 mb-3">
              <Trash2 className="h-5 w-5" />
            </div>
            <h3 id="delete-user-dialog-title" className="text-base font-bold text-[#142B4A]">
              Delete User Account?
            </h3>
            <p className="text-xs text-slate-500 mt-2 leading-relaxed">
              Are you sure you want to permanently delete{" "}
              <span className="font-semibold text-slate-700">{deleteConfirmUser.name}</span>{" "}
              ({deleteConfirmUser.email})? This will permanently remove their authentication credentials and account profile. This action cannot be undone.
            </p>

            <div className="flex items-center justify-end gap-2.5 mt-5">
              <button
                type="button"
                onClick={() => setDeleteConfirmUser(null)}
                disabled={actionLoading}
                className="px-3.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-lg transition"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDeleteUser}
                disabled={actionLoading}
                className="px-4 py-1.5 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg transition shadow-sm disabled:opacity-50"
              >
                {actionLoading ? "Deleting..." : "Yes, Delete User"}
              </button>
            </div>
          </div>
        </AdminModalBackdrop>
      )}
    </div>
  );
}
