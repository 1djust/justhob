"use client";

import * as React from "react";
import { AlertCircle, ChevronDown, Info, X } from "lucide-react";
import { apiFetch, API_BASE_URL } from "@/lib/api";
import { Button } from "@/components/shared/Button";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import type { Lease } from "./types";

interface PaymentFormProps {
  workspaceId: string;
  leases: Lease[];
  canManageBilling?: boolean;
  onComplete: () => void;
}

export function PaymentForm({
  workspaceId,
  leases,
  canManageBilling = true,
  onComplete,
}: PaymentFormProps) {
  const queryClient = useQueryClient();
  const [formData, setFormData] = React.useState({
    leaseId: "",
    amount: "",
    dueDate: "",
    status: "PENDING",
    note: "",
  });
  const [error, setError] = React.useState<string | null>(null);
  const isSubmittingRef = React.useRef(false);

  React.useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onComplete();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [onComplete]);

  const handleLeaseChange = (leaseId: string) => {
    const lease = leases.find((l) => l.id === leaseId);
    setFormData((prev) => ({
      ...prev,
      leaseId,
      amount: lease?.yearlyRent ? String(lease.yearlyRent) : prev.amount,
    }));
  };

  const createMutation = useMutation({
    mutationFn: async () => {
      await apiFetch(`${API_BASE_URL}/api/workspaces/${workspaceId}/payments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(formData),
        credentials: "include",
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["payments", workspaceId] });
      queryClient.invalidateQueries({
        queryKey: ["overdue-payments", workspaceId],
      });
      onComplete();
    },
    onError: (e: Error) => {
      if (e.message) {
        setError(e.message);
      } else {
        setError("Failed to record payment. Please try again.");
      }
    },
    onSettled: () => {
      isSubmittingRef.current = false;
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmittingRef.current || createMutation.isPending) return;
    isSubmittingRef.current = true;
    setError(null);
    createMutation.mutate();
  };
  const loading = createMutation.isPending;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="record-offline-payment-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#060B19]/65 backdrop-blur-[2px] animate-in fade-in duration-150"
      onClick={() => onComplete()}
    >
      <div
        className="relative bg-white dark:bg-[#0D1829] rounded-xl border border-slate-200 dark:border-slate-800 shadow-xl max-w-xl w-full max-h-[90vh] overflow-y-auto animate-in zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-[#0A1324]">
          <div>
            <h4
              id="record-offline-payment-title"
              className="text-base font-semibold text-[#0A192F] dark:text-slate-50"
            >
              Record Offline Payment
            </h4>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Log a manual rent invoice or cash settlement to the ledger.
            </p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => onComplete()}
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </Button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5">
          {/* Digital transfers info callout */}
          <div className="flex items-start gap-2.5 px-3.5 py-2.5 rounded-lg bg-[#EFF6FF] dark:bg-[#0066FF]/15 border border-[#BFDBFE] dark:border-[#3B82F6]/30 text-xs text-[#0A192F] dark:text-slate-100">
            <Info className="w-4 h-4 text-[#0066FF] dark:text-[#60A5FA] shrink-0 mt-0.5" />
            <p>
              Digital payments submitted by tenants automatically route to your{" "}
              <span className="font-semibold">Pending Verification</span> queue.
            </p>
          </div>

          {error && (
            <div className="p-3.5 rounded-lg bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                <div>
                  <h5 className="text-xs font-semibold text-rose-900 dark:text-rose-100">
                    Action Blocked
                  </h5>
                  <p className="text-xs text-rose-700 dark:text-rose-300 mt-0.5">
                    {error}
                  </p>
                </div>
              </div>
              {error.includes("limit reached") &&
                (canManageBilling ? (
                  <Link
                    href="/#pricing"
                    className="whitespace-nowrap px-3 py-1.5 bg-[#0066FF] text-white text-xs font-medium rounded-md hover:bg-[#0052CC] transition-colors text-center"
                  >
                    Upgrade to Pro
                  </Link>
                ) : (
                  <span className="text-[11px] font-medium text-rose-700 dark:text-rose-300">
                    Contact your property manager to increase workspace limits.
                  </span>
                ))}
            </div>
          )}

          <div className="grid gap-4 md:grid-cols-2">
            <div className="md:col-span-2 space-y-1.5">
              <label
                htmlFor="payment-lease"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Occupancy / Lease Agreement
              </label>
              <div className="relative">
                <select
                  id="payment-lease"
                  required
                  value={formData.leaseId}
                  onChange={(e) => handleLeaseChange(e.target.value)}
                  className="w-full h-10 pl-3 pr-9 border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#060B19] text-sm font-medium text-[#0A192F] dark:text-slate-100 appearance-none cursor-pointer"
                >
                  <option value="">
                    {leases.length === 0
                      ? "Loading leases..."
                      : "Select active tenant lease..."}
                  </option>
                  {leases.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.tenant?.name} — {l.property?.name}{" "}
                      {l.unit?.unitNumber ? `(Unit ${l.unit.unitNumber})` : ""} —
                      ₦{l.yearlyRent?.toLocaleString()}
                    </option>
                  ))}
                </select>
                <ChevronDown className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="payment-amount"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Payment Amount (₦)
              </label>
              <input
                id="payment-amount"
                type="number"
                step="0.01"
                min="0"
                required
                readOnly
                value={formData.amount}
                className="w-full h-10 px-3 border border-slate-200 dark:border-slate-800 rounded-lg bg-slate-50 dark:bg-[#0A1324] text-sm font-mono font-semibold tabular-nums text-slate-600 dark:text-slate-300 cursor-not-allowed"
                placeholder="0.00"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="payment-due-date"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Due Date
              </label>
              <input
                id="payment-due-date"
                type="date"
                required
                value={formData.dueDate}
                onChange={(e) =>
                  setFormData({ ...formData, dueDate: e.target.value })
                }
                className="w-full h-10 px-3 border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#060B19] text-sm font-medium text-[#0A192F] dark:text-slate-100"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="payment-status"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Initial Status
              </label>
              <div className="relative">
                <select
                  id="payment-status"
                  value={formData.status}
                  onChange={(e) =>
                    setFormData({ ...formData, status: e.target.value })
                  }
                  className="w-full h-10 pl-3 pr-9 border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#060B19] text-sm font-medium text-[#0A192F] dark:text-slate-100 appearance-none cursor-pointer"
                >
                  <option value="PENDING">PENDING</option>
                  <option value="PAID">PAID</option>
                </select>
                <ChevronDown className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="payment-note"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Reference / Note
              </label>
              <input
                id="payment-note"
                value={formData.note}
                onChange={(e) =>
                  setFormData({ ...formData, note: e.target.value })
                }
                className="w-full h-10 px-3 border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#060B19] text-sm text-[#0A192F] dark:text-slate-100 placeholder:text-slate-400"
                placeholder="e.g. Annual Rent Payment 2026"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-4 border-t border-slate-200 dark:border-slate-800">
            <Button
              type="button"
              variant="outline"
              size="md"
              onClick={() => onComplete()}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="md"
              disabled={loading}
              isLoading={loading}
            >
              {loading ? "Recording..." : "Record Payment"}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
