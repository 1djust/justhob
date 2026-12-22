"use client";

import * as React from "react";
import {
  CheckCircle2,
  Building,
  ThumbsDown,
  X,
  ThumbsUp,
} from "lucide-react";
import { apiFetch, API_BASE_URL } from "@/lib/api";
import { useSignedAssetUrl } from "@/lib/signed-asset";
import { Button } from "@/components/shared/Button";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { Payment, PaymentTransaction } from "./types";

interface ReviewPaymentModalProps {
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

export function ReviewPaymentModal({
  payment,
  workspaceId,
  onClose,
  onComplete,
}: ReviewPaymentModalProps) {
  const queryClient = useQueryClient();
  const signedProofUrl = useSignedAssetUrl(payment.proofUrl);
  const [action, setAction] = React.useState<"approve" | "reject" | null>(null);
  const [rejectionReason, setRejectionReason] = React.useState("");

  React.useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  const pendingTx = payment.transactions?.find(
    (t: PaymentTransaction) => t.status === "PENDING",
  );
  const defaultAmount = pendingTx
    ? pendingTx.amount
    : payment.amount - (payment.amountPaid || 0);

  const [approvedAmountPaid] = React.useState<string>(String(defaultAmount));

  const reviewMutation = useMutation({
    mutationFn: async (status: "PAID" | "REJECTED") => {
      if (status === "REJECTED" && !rejectionReason.trim()) {
        throw new Error("Rejection reason required");
      }

      const numAmount = Number(approvedAmountPaid);
      if (status === "PAID" && (isNaN(numAmount) || numAmount <= 0)) {
        throw new Error("Please enter a valid amount received.");
      }

      await apiFetch(
        `${API_BASE_URL}/api/workspaces/${workspaceId}/payments/${payment.id}/review`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            status,
            ...(status === "PAID" ? { approvedAmountPaid: numAmount } : {}),
            ...(status === "REJECTED"
              ? { rejectionReason: rejectionReason.trim() }
              : {}),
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
    onError: (e: Error) => {
      alert(e.message || "Failed to review payment");
    },
  });

  const handleReview = (status: "PAID" | "REJECTED") => {
    reviewMutation.mutate(status);
  };
  const loading = reviewMutation.isPending;

  const remainingAfterApproval = Math.max(
    0,
    payment.amount - ((payment.amountPaid || 0) + Number(approvedAmountPaid)),
  );
  const balanceDue = Math.max(0, payment.amount - (payment.amountPaid || 0));

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="review-payment-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#060B19]/65 backdrop-blur-[2px] animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        className="relative bg-white dark:bg-[#0D1829] rounded-xl border border-slate-200 dark:border-slate-800 shadow-xl max-w-lg w-full max-h-[90vh] overflow-y-auto animate-in zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-[#0A1324]">
          <div>
            <h3
              id="review-payment-title"
              className="text-base font-semibold text-[#0A192F] dark:text-slate-50"
            >
              Review Payment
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

        {/* Body */}
        <div className="p-6 space-y-5">
          {/* Tenant + Property Summary */}
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0A1324] overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-md bg-[#0A192F] dark:bg-[#0066FF] text-white flex items-center justify-center text-xs font-semibold shrink-0">
                  {(payment.lease?.tenant?.name || "T").charAt(0).toUpperCase()}
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-[#0A192F] dark:text-slate-50 truncate">
                    {payment.lease?.tenant?.name || "Unknown Tenant"}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1 truncate">
                    <Building className="w-3 h-3 shrink-0" />
                    {payment.lease?.property?.name || "Unassigned property"}
                  </p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-slate-200/80 dark:divide-slate-800">
              <div className="p-3">
                <span className="block text-[10px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Total Invoice
                </span>
                <span className="font-mono text-sm font-semibold tabular-nums text-[#0A192F] dark:text-slate-50 mt-0.5 block">
                  ₦{formatMoney(payment.amount)}
                </span>
              </div>

              <div className="p-3">
                <span className="block text-[10px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {pendingTx ? "Claimed Transfer" : "Partial Paid"}
                </span>
                <span className="font-mono text-sm font-semibold tabular-nums text-amber-700 dark:text-amber-400 mt-0.5 block">
                  ₦
                  {formatMoney(
                    pendingTx ? pendingTx.amount : payment.amountPaid || 0,
                  )}
                </span>
              </div>

              <div className="p-3 col-span-2 sm:col-span-1">
                <span className="block text-[10px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Balance Due
                </span>
                <span className="font-mono text-sm font-semibold tabular-nums text-[#0A192F] dark:text-slate-100 mt-0.5 block">
                  ₦{formatMoney(balanceDue)}
                </span>
              </div>
            </div>

            {payment.balancePromise && (
              <div className="px-4 py-2 border-t border-slate-200/80 dark:border-slate-800 bg-amber-50/50 dark:bg-amber-950/20 flex items-center justify-between text-xs">
                <span className="text-slate-600 dark:text-slate-400">
                  Balance Promise Date
                </span>
                <span className="font-mono font-medium text-amber-800 dark:text-amber-300">
                  {new Date(payment.balancePromise).toLocaleDateString()}
                </span>
              </div>
            )}
          </div>

          {/* Proof preview */}
          {payment.proofUrl && (
            <div className="rounded-lg overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100/70 dark:bg-[#060B19] p-2">
              <img
                src={signedProofUrl}
                alt="Proof of payment"
                className="w-full max-h-[220px] object-contain rounded"
              />
            </div>
          )}

          {payment.note && (
            <div className="p-3.5 bg-slate-50 dark:bg-[#0A1324] border border-slate-200/80 dark:border-slate-800 rounded-lg">
              <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
                Tenant Note
              </p>
              <p className="text-sm text-slate-700 dark:text-slate-300">
                {payment.note}
              </p>
            </div>
          )}

          {/* Action selection */}
          {action === null && (
            <div className="flex items-center gap-3 pt-1">
              <Button
                type="button"
                variant="outline"
                size="lg"
                onClick={() => setAction("reject")}
                className="flex-1 text-rose-600 border-rose-200 hover:bg-rose-50 hover:text-rose-700 dark:border-rose-900/60 dark:text-rose-400 dark:hover:bg-rose-950/30"
              >
                <ThumbsDown className="w-4 h-4" />
                Reject
              </Button>
              <Button
                type="button"
                variant="success"
                size="lg"
                onClick={() => setAction("approve")}
                className="flex-1"
              >
                <ThumbsUp className="w-4 h-4" />
                Approve
              </Button>
            </div>
          )}

          {/* Approve confirmation */}
          {action === "approve" && (
            <div className="space-y-4 pt-1 animate-in fade-in duration-150">
              <div className="p-4 bg-emerald-50/60 dark:bg-emerald-950/25 rounded-lg border border-emerald-200 dark:border-emerald-900/60 space-y-3">
                <p className="text-sm font-semibold text-emerald-900 dark:text-emerald-200">
                  Confirm Amount Received
                </p>
                <div>
                  <label
                    htmlFor="approved-amount-paid"
                    className="block text-xs font-medium text-emerald-800 dark:text-emerald-300 mb-1"
                  >
                    Amount (₦)
                  </label>
                  <input
                    id="approved-amount-paid"
                    type="number"
                    value={approvedAmountPaid}
                    readOnly
                    className="w-full h-10 px-3 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-white/80 dark:bg-[#060B19] text-sm font-mono font-semibold tabular-nums text-emerald-950 dark:text-emerald-100 cursor-not-allowed"
                  />
                </div>
                {(payment.amountPaid || 0) + Number(approvedAmountPaid) <
                payment.amount ? (
                  <p className="text-xs font-medium text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 p-2.5 rounded-md border border-amber-200 dark:border-amber-900/60">
                    This will be recorded as a partial payment. Remaining balance of{" "}
                    <span className="font-mono font-semibold tabular-nums">
                      ₦{formatMoney(remainingAfterApproval)}
                    </span>{" "}
                    will stay open.
                  </p>
                ) : (
                  <p className="text-xs font-medium text-emerald-800 dark:text-emerald-300 bg-emerald-100/60 dark:bg-emerald-950/40 p-2.5 rounded-md border border-emerald-200 dark:border-emerald-800/60">
                    This clears the remaining balance and marks the invoice as
                    fully settled.
                  </p>
                )}
                <p className="text-[11px] text-emerald-800/80 dark:text-emerald-300/80">
                  The tenant will be notified and a settlement receipt will be
                  generated.
                </p>
              </div>

              <div className="flex gap-2.5">
                <Button
                  type="button"
                  variant="outline"
                  size="md"
                  onClick={() => setAction(null)}
                  disabled={loading}
                  className="flex-1"
                >
                  Back
                </Button>
                <Button
                  type="button"
                  variant="success"
                  size="md"
                  onClick={() => handleReview("PAID")}
                  disabled={loading}
                  isLoading={loading}
                  className="flex-1"
                >
                  {!loading && <CheckCircle2 className="w-4 h-4" />}
                  Confirm Approval
                </Button>
              </div>
            </div>
          )}

          {/* Reject with reason */}
          {action === "reject" && (
            <div className="space-y-3 pt-1 animate-in fade-in duration-150">
              <div>
                <label
                  htmlFor="rejection-reason"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Rejection Reason *
                </label>
                <textarea
                  id="rejection-reason"
                  value={rejectionReason}
                  onChange={(e) => setRejectionReason(e.target.value)}
                  rows={3}
                  placeholder="e.g. Transfer amount does not match invoice, receipt is illegible..."
                  className="w-full px-3 py-2.5 border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#060B19] text-sm text-[#0A192F] dark:text-slate-100 placeholder:text-slate-400 resize-none"
                  autoFocus
                />
              </div>
              <div className="flex gap-2.5">
                <Button
                  type="button"
                  variant="outline"
                  size="md"
                  onClick={() => {
                    setAction(null);
                    setRejectionReason("");
                  }}
                  disabled={loading}
                  className="flex-1"
                >
                  Back
                </Button>
                <Button
                  type="button"
                  variant="danger"
                  size="md"
                  onClick={() => handleReview("REJECTED")}
                  disabled={loading || !rejectionReason.trim()}
                  isLoading={loading}
                  className="flex-1"
                >
                  {!loading && <ThumbsDown className="w-4 h-4" />}
                  Reject Payment
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
