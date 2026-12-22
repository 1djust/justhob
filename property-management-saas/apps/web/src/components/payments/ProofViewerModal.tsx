"use client";

import * as React from "react";
import { Image as ImageIcon, X, Landmark } from "lucide-react";
import { Button } from "@/components/shared/Button";
import { useSignedAssetUrl } from "@/lib/signed-asset";
import { resolveBankName, type RentCollectionAccount } from "@/lib/nigerian-banks";
import type { Payment } from "./types";

interface ProofViewerModalProps {
  payment: Payment;
  receivingAccount?: RentCollectionAccount;
  onClose: () => void;
}

function formatMoney(value: number): string {
  return value.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function ProofViewerModal({
  payment,
  receivingAccount,
  onClose,
}: ProofViewerModalProps) {
  const signedProofUrl = useSignedAssetUrl(payment.proofUrl);
  React.useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="proof-viewer-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#060B19]/65 backdrop-blur-[2px] animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        className="relative bg-white dark:bg-[#0D1829] rounded-xl border border-slate-200 dark:border-slate-800 shadow-xl max-w-2xl w-full max-h-[88vh] flex flex-col overflow-hidden animate-in zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-[#0A1324]">
          <div>
            <h3
              id="proof-viewer-title"
              className="text-base font-semibold text-[#0A192F] dark:text-slate-50"
            >
              Proof of Payment
            </h3>
            <div className="flex items-center gap-2 flex-wrap mt-1">
              <span className="text-xs text-slate-600 dark:text-slate-400">
                {payment.lease?.tenant?.name || "Unknown Tenant"}
              </span>
              <span className="text-slate-300 dark:text-slate-700">•</span>
              <span className="font-mono text-xs font-semibold tabular-nums text-[#0A192F] dark:text-slate-100">
                ₦{formatMoney(payment.amount)}
              </span>
              {payment.amountPaid &&
                payment.amountPaid > 0 &&
                payment.amountPaid < payment.amount && (
                  <span className="inline-flex items-center px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800 font-mono text-[11px] font-medium tabular-nums">
                    Partial Paid: ₦{formatMoney(payment.amountPaid)}
                  </span>
                )}
            </div>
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

        {/* Receiving Rent Account Strip */}
        {receivingAccount?.accountNumber && (
          <div className="px-6 py-2.5 border-b border-[#BFDBFE] dark:border-[#3B82F6]/30 bg-[#EFF6FF]/70 dark:bg-[#0A1324] flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[#0052CC] dark:text-[#60A5FA]">
              <Landmark className="w-3.5 h-3.5" />
              Receiving Rent Account:
            </span>
            <span className="font-medium text-slate-700 dark:text-slate-300">
              {resolveBankName(receivingAccount.bankCode)}
            </span>
            <span className="font-mono font-semibold tabular-nums text-[#0A192F] dark:text-slate-100">
              {receivingAccount.accountNumber}
            </span>
            {receivingAccount.accountName && (
              <span className="text-slate-600 dark:text-slate-400">
                · {receivingAccount.accountName}
              </span>
            )}
          </div>
        )}

        {/* Proof Canvas */}
        <div className="p-6 flex-1 flex items-center justify-center overflow-auto bg-slate-100/70 dark:bg-[#060B19]">
          {payment.proofUrl ? (
            <img
              src={signedProofUrl}
              alt="Proof of payment"
              className="max-w-full max-h-[58vh] rounded-lg object-contain border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1829]"
            />
          ) : (
            <div className="flex flex-col items-center text-slate-400 py-12">
              <ImageIcon className="w-12 h-12 mb-3 opacity-50" />
              <p className="text-sm font-medium">No proof image available</p>
            </div>
          )}
        </div>

        {/* Note + Footer */}
        <div className="px-6 py-4 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1829] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          {payment.note ? (
            <div className="text-xs text-slate-600 dark:text-slate-400 min-w-0">
              <span className="font-medium text-[#0A192F] dark:text-slate-200 mr-1.5">
                Tenant Note:
              </span>
              <span className="break-words">{payment.note}</span>
            </div>
          ) : (
            <span className="text-xs font-mono text-slate-400 dark:text-slate-500">
              INV-{payment.id.slice(0, 5).toUpperCase()}
            </span>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onClose}
            className="shrink-0 self-end sm:self-auto"
          >
            Close
          </Button>
        </div>
      </div>
    </div>
  );
}
