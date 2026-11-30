"use client";

import * as React from "react";
import { CheckCircle2, Building, X, FileText } from "lucide-react";
import { Button } from "@/components/shared/Button";
import { resolveBankName, type RentCollectionAccount } from "@/lib/nigerian-banks";
import type { Payment } from "./types";

interface ReceiptModalProps {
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

export function ReceiptModal({
  payment,
  receivingAccount,
  onClose,
}: ReceiptModalProps) {
  React.useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  const printReceipt = () => {
    window.print();
  };

  const receiptCode =
    payment.receiptId || `RCPT-${payment.id.split("-")[0].toUpperCase()}`;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="settlement-receipt-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#060B19]/65 backdrop-blur-[2px] animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        className="relative bg-white dark:bg-[#0D1829] rounded-xl border border-slate-200 dark:border-slate-800 shadow-xl max-w-md w-full overflow-hidden animate-in zoom-in-95 duration-150 print:shadow-none print:rounded-none print:border-slate-300"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Crisp Brand Cobalt Hairline */}
        <div className="h-1 bg-[#0066FF]" />

        <div className="p-6 space-y-6">
          {/* Voucher Header */}
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-lg bg-[#0A192F] dark:bg-[#0066FF] flex items-center justify-center shrink-0">
                <Building className="w-4 h-4 text-white" />
              </div>
              <div>
                <h3
                  id="settlement-receipt-title"
                  className="text-sm font-semibold text-[#0A192F] dark:text-slate-50"
                >
                  PropertyStack
                </h3>
                <p className="font-mono text-[10px] font-medium uppercase tracking-wider text-[#0066FF] dark:text-[#60A5FA]">
                  Settlement Receipt
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <span className="font-mono text-xs text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-[#13223D] border border-slate-200 dark:border-slate-700 px-2 py-1 rounded">
                {receiptCode}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={onClose}
                aria-label="Close receipt"
                className="print:hidden"
              >
                <X className="w-4 h-4" />
              </Button>
            </div>
          </div>

          {/* Settled Amount Block */}
          <div className="p-4 rounded-lg bg-slate-50 dark:bg-[#0A1324] border border-slate-200/80 dark:border-slate-800">
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <span className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Total Settled
              </span>
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800/60 px-2 py-0.5 rounded">
                <CheckCircle2 className="w-3 h-3" />
                Settled
              </span>
            </div>
            <div className="font-mono text-3xl font-semibold tabular-nums tracking-tight text-[#0A192F] dark:text-slate-50">
              ₦{formatMoney(payment.amountPaid ?? payment.amount)}
            </div>
          </div>

          {/* Key-Value Details */}
          <div className="divide-y divide-slate-100 dark:divide-slate-800/80 border-y border-slate-200/80 dark:border-slate-800 text-sm">
            <div className="py-2.5 flex items-center justify-between gap-4">
              <span className="text-xs text-slate-500 dark:text-slate-400">
                Tenant
              </span>
              <span className="font-medium text-[#0A192F] dark:text-slate-50 text-right">
                {payment.lease?.tenant?.name || "Unknown"}
              </span>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-4">
              <span className="text-xs text-slate-500 dark:text-slate-400">
                Property
              </span>
              <span className="font-medium text-[#0A192F] dark:text-slate-50 text-right">
                {payment.lease?.property?.name || "Unknown"}
              </span>
            </div>
            {receivingAccount?.accountNumber && (
              <div className="py-2.5 flex items-center justify-between gap-4">
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Paid Into Account
                </span>
                <span className="font-medium text-[#0A192F] dark:text-slate-50 text-right">
                  {resolveBankName(receivingAccount.bankCode)} ·{" "}
                  <span className="font-mono tabular-nums">
                    {receivingAccount.accountNumber}
                  </span>
                  {receivingAccount.accountName
                    ? ` (${receivingAccount.accountName})`
                    : ""}
                </span>
              </div>
            )}
            <div className="py-2.5 flex items-center justify-between gap-4">
              <span className="text-xs text-slate-500 dark:text-slate-400">
                Settlement Date
              </span>
              <span className="font-mono text-xs font-medium text-[#0A192F] dark:text-slate-100 text-right">
                {payment.paidDate
                  ? new Date(payment.paidDate).toLocaleDateString(undefined, {
                      dateStyle: "long",
                    })
                  : "N/A"}
              </span>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-4">
              <span className="text-xs text-slate-500 dark:text-slate-400">
                Method
              </span>
              <span className="font-medium text-[#0A192F] dark:text-slate-100 text-right">
                {payment.paymentMethod || "Manual Verification"}
              </span>
            </div>
          </div>

          {/* Installment History */}
          {payment.transactions && payment.transactions.length > 0 && (
            <div>
              <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2.5">
                Installment Ledger
              </p>
              <div className="divide-y divide-slate-100 dark:divide-slate-800/80 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-[#0A1324]">
                {payment.transactions.map((t, idx) => (
                  <div
                    key={t.id || idx}
                    className="flex justify-between items-center px-3 py-2 text-xs"
                  >
                    <span className="font-mono font-semibold tabular-nums text-[#0A192F] dark:text-slate-100">
                      ₦{formatMoney(t.amount)}
                    </span>
                    <span className="font-mono text-slate-500 dark:text-slate-400">
                      {new Date(t.paidDate).toLocaleDateString()}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer Actions (Hidden on Print) */}
        <div className="flex items-center gap-2.5 px-6 py-4 bg-slate-50/80 dark:bg-[#0A1324] border-t border-slate-200 dark:border-slate-800 print:hidden">
          <Button
            type="button"
            variant="outline"
            size="md"
            onClick={onClose}
            className="flex-1"
          >
            Close
          </Button>
          <Button
            type="button"
            variant="primary"
            size="md"
            onClick={printReceipt}
            className="flex-1"
          >
            <FileText className="w-4 h-4" />
            Print PDF
          </Button>
        </div>
      </div>
    </div>
  );
}
