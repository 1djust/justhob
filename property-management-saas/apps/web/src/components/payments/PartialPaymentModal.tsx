"use client";

import * as React from "react";
import { X } from "lucide-react";
import { apiFetch, API_BASE_URL } from "@/lib/api";
import { Button } from "@/components/shared/Button";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { Payment } from "./types";

interface PartialPaymentModalProps {
  payment: Payment;
  workspaceId: string;
  onClose: () => void;
  onComplete: () => void;
}

function formatMoney(value: number): string {
  return value.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function PartialPaymentModal({
  payment,
  workspaceId,
  onClose,
  onComplete,
}: PartialPaymentModalProps) {
  const queryClient = useQueryClient();
  const [amount, setAmount] = React.useState("");
  const [date, setDate] = React.useState("");
  const [note, setNote] = React.useState("");
  const isSubmittingRef = React.useRef(false);

  React.useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  const partialMutation = useMutation({
    mutationFn: async () => {
      await apiFetch(
        `${API_BASE_URL}/api/workspaces/${workspaceId}/payments/${payment.id}/partial-pay`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            amountPaid: parseFloat(amount),
            balancePromise: date || undefined,
            balanceNote: note || undefined,
          }),
          credentials: "include",
        },
      );
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["payments", workspaceId] });
      queryClient.invalidateQueries({
        queryKey: ["overdue-payments", workspaceId],
      });
      onComplete();
    },
    onError: (err: Error) => {
      alert(err.message || "Failed to record partial payment");
    },
    onSettled: () => {
      isSubmittingRef.current = false;
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmittingRef.current || partialMutation.isPending) return;
    isSubmittingRef.current = true;
    partialMutation.mutate();
  };
  const loading = partialMutation.isPending;

  const alreadyPaid = payment.amountPaid || 0;
  const remaining = Math.max(0, payment.amount - alreadyPaid);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="partial-payment-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#060B19]/65 backdrop-blur-[2px] animate-in fade-in duration-150"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        className="relative bg-white dark:bg-[#0D1829] rounded-xl border border-slate-200 dark:border-slate-800 shadow-xl max-w-md w-full overflow-hidden animate-in zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-[#0A1324] flex items-center justify-between">
          <div>
            <h3
              id="partial-payment-title"
              className="text-base font-semibold text-[#0A192F] dark:text-slate-50"
            >
              Record Partial Payment
            </h3>
            <p className="text-xs font-mono text-slate-500 dark:text-slate-400 mt-0.5">
              INV-{payment.id.slice(0, 5).toUpperCase()}
            </p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={onClose}
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </Button>
        </div>

        <div className="p-6 space-y-4 max-h-[65vh] overflow-y-auto">
          {/* 3-Column Balance Summary */}
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0A1324] grid grid-cols-3 divide-x divide-slate-200 dark:divide-slate-800">
            <div className="p-3">
              <span className="block text-[10px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Total Due
              </span>
              <span className="font-mono text-xs font-semibold tabular-nums text-[#0A192F] dark:text-slate-50 mt-0.5 block">
                ₦{formatMoney(payment.amount)}
              </span>
            </div>
            <div className="p-3">
              <span className="block text-[10px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Paid
              </span>
              <span className="font-mono text-xs font-semibold tabular-nums text-emerald-700 dark:text-emerald-400 mt-0.5 block">
                ₦{formatMoney(alreadyPaid)}
              </span>
            </div>
            <div className="p-3">
              <span className="block text-[10px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Remaining
              </span>
              <span className="font-mono text-xs font-semibold tabular-nums text-amber-700 dark:text-amber-400 mt-0.5 block">
                ₦{formatMoney(remaining)}
              </span>
            </div>
          </div>

          {payment.transactions && payment.transactions.length > 0 && (
            <div>
              <h4 className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
                Payment History
              </h4>
              <div className="divide-y divide-slate-100 dark:divide-slate-800/80 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-[#0A1324]">
                {payment.transactions.map((t, idx) => (
                  <div
                    key={t.id || idx}
                    className="flex justify-between items-center px-3 py-2.5"
                  >
                    <div>
                      <p className="font-mono text-xs font-semibold tabular-nums text-[#0A192F] dark:text-slate-100">
                        ₦{formatMoney(t.amount)}
                      </p>
                      <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        {new Date(t.paidDate).toLocaleDateString()}
                      </p>
                    </div>
                    {t.status === "COMPLETED" ? (
                      <span className="text-[10px] font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 dark:text-emerald-400 dark:bg-emerald-950/40 dark:border-emerald-800/60 px-2 py-0.5 rounded uppercase">
                        Paid
                      </span>
                    ) : (
                      <span className="text-[10px] font-medium text-amber-800 bg-amber-50 border border-amber-200 dark:text-amber-300 dark:bg-amber-950/40 dark:border-amber-800/60 px-2 py-0.5 rounded uppercase">
                        {t.status}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          <div>
            <label
              htmlFor="partial-amount"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Amount Paid Now (₦)
            </label>
            <input
              id="partial-amount"
              type="number"
              step="0.01"
              required
              max={remaining}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0.00"
              className="w-full h-10 px-3 border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#060B19] text-sm font-mono font-semibold tabular-nums text-[#0A192F] dark:text-slate-50 placeholder:text-slate-400"
            />
          </div>

          <div>
            <label
              htmlFor="partial-promise-date"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Promise Date for Balance
            </label>
            <input
              id="partial-promise-date"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full h-10 px-3 border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#060B19] text-sm font-medium text-[#0A192F] dark:text-slate-100"
            />
          </div>

          <div>
            <label
              htmlFor="partial-note"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Note / Agreement
            </label>
            <textarea
              id="partial-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={2}
              className="w-full px-3 py-2 border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#060B19] text-sm text-[#0A192F] dark:text-slate-100 placeholder:text-slate-400 resize-none"
              placeholder="e.g. Tenant agreed to clear remaining balance next Friday."
            />
          </div>
        </div>

        <div className="px-6 py-4 bg-slate-50/80 dark:bg-[#0A1324] border-t border-slate-200 dark:border-slate-800 flex items-center gap-2.5">
          <Button
            type="button"
            variant="outline"
            size="md"
            onClick={onClose}
            className="flex-1"
          >
            Cancel
          </Button>
          <Button
            type="submit"
            variant="primary"
            size="md"
            disabled={loading}
            isLoading={loading}
            className="flex-1"
          >
            {loading ? "Saving..." : "Record Partial Payment"}
          </Button>
        </div>
      </form>
    </div>
  );
}
