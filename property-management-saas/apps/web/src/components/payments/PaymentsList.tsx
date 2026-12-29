"use client";

import * as React from "react";
import {
  CreditCard,
  Search,
  Building,
  FileCheck,
  Eye,
  Printer,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  ChevronDown,
  CheckCircle2,
  Wallet,
  X,
  Landmark,
  Copy,
  Check,
  Settings2,
} from "lucide-react";
import { apiFetch, API_BASE_URL } from "@/lib/api";
import { resolveBankName } from "@/lib/nigerian-banks";
import { useRealtime } from "@/components/providers/RealtimeProvider";
import { ExportButton } from "@/components/shared/ExportButton";
import { Button } from "@/components/shared/Button";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import type { Lease, Payment, PaymentTransaction } from "./types";
import { ProofViewerModal } from "./ProofViewerModal";
import { ReviewPaymentModal } from "./ReviewPaymentModal";
import { ReceiptModal } from "./ReceiptModal";
import { PaymentForm } from "./PaymentForm";
import { PartialPaymentModal } from "./PartialPaymentModal";
import { BankChangeRequestBanner } from "./BankChangeRequestBanner";

interface PaymentsListProps {
  workspaceId: string;
  leases: Lease[];
  isPropertyManager?: boolean;
  plan?: string;
  canManageBilling?: boolean;
  onManageOwners?: () => void;
}

function formatMoney(value: number): string {
  return value.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function getStatusConfig(status: string): {
  badgeClass: string;
  dotClass: string;
  label: string;
} {
  switch (status) {
    case "PAID":
      return {
        badgeClass:
          "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-400 dark:border-emerald-800/60",
        dotClass: "bg-emerald-600 dark:bg-emerald-400",
        label: "Paid",
      };
    case "UNDER_REVIEW":
      return {
        badgeClass:
          "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/60",
        dotClass: "bg-amber-500 dark:bg-amber-400",
        label: "Under Review",
      };
    case "PARTIALLY_PAID":
      return {
        badgeClass:
          "bg-[#EFF6FF] text-[#0052CC] border-[#BFDBFE] dark:bg-[#0066FF]/15 dark:text-[#60A5FA] dark:border-[#3B82F6]/30",
        dotClass: "bg-[#0066FF] dark:bg-[#60A5FA]",
        label: "Partially Paid",
      };
    case "OVERDUE":
      return {
        badgeClass:
          "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-400 dark:border-rose-800/60",
        dotClass: "bg-rose-600 dark:bg-rose-400",
        label: "Overdue",
      };
    default:
      return {
        badgeClass:
          "bg-slate-100 text-slate-700 border-slate-200 dark:bg-[#13223D] dark:text-slate-300 dark:border-slate-700",
        dotClass: "bg-slate-500 dark:bg-slate-400",
        label: "Pending",
      };
  }
}

export function PaymentsList({
  workspaceId,
  leases,
  isPropertyManager = true,
  plan,
  canManageBilling = true,
  onManageOwners,
}: PaymentsListProps) {
  const queryClient = useQueryClient();
  const { socket, joinWorkspace } = useRealtime();
  const [showForm, setShowForm] = React.useState(false);
  const [filter, setFilter] = React.useState<string>("");
  const [searchQuery, setSearchQuery] = React.useState("");
  const [page, setPage] = React.useState(1);
  const [reviewingPayment, setReviewingPayment] =
    React.useState<Payment | null>(null);
  const [proofViewPayment, setProofViewPayment] =
    React.useState<Payment | null>(null);
  const [receiptViewPayment, setReceiptViewPayment] =
    React.useState<Payment | null>(null);
  const [partialPaymentView, setPartialPaymentView] =
    React.useState<Payment | null>(null);
  const [selectedPayments, setSelectedPayments] = React.useState<Set<string>>(
    new Set(),
  );
  const [sortOrder, setSortOrder] = React.useState<"asc" | "desc" | null>(null);
  const [copiedBankAccount, setCopiedBankAccount] = React.useState(false);

  const { data: workspaceBank } = useQuery({
    queryKey: ["workspace-bank", workspaceId],
    queryFn: async () => {
      const data = await apiFetch(`${API_BASE_URL}/api/workspaces`, {
        credentials: "include",
      });
      const list = (data.workspaces || []) as Array<{
        workspaceId?: string;
        workspace?: {
          id: string;
          bankCode?: string | null;
          accountNumber?: string | null;
          accountName?: string | null;
        };
        bankCode?: string | null;
        accountNumber?: string | null;
        accountName?: string | null;
      }>;
      const match = list.find(
        (w) => w.workspaceId === workspaceId || w.workspace?.id === workspaceId,
      );
      if (!match) return null;
      if (!isPropertyManager && match.bankCode && match.accountNumber) {
        return {
          bankCode: match.bankCode,
          accountNumber: match.accountNumber,
          accountName: match.accountName || null,
        };
      }
      return null;
    },
    enabled: !!workspaceId,
  });

  const {
    data: paymentsData,
    isLoading: loading,
    isError: isPaymentsError,
    refetch: refetchPayments,
  } = useQuery({
    queryKey: ["payments", workspaceId, page, filter],
    queryFn: async () => {
      const url = `${API_BASE_URL}/api/workspaces/${workspaceId}/payments?page=${page}&limit=15${filter ? `&status=${filter}` : ""}`;
      const data = await apiFetch(url, { credentials: "include" });
      return data;
    },
    enabled: !!workspaceId,
  });

  const payments: Payment[] = React.useMemo(
    () => paymentsData?.payments || [],
    [paymentsData?.payments],
  );
  const totalPages = paymentsData?.pagination?.totalPages || 1;

  React.useEffect(() => {
    if (workspaceId) {
      joinWorkspace(workspaceId);
    }
  }, [workspaceId, joinWorkspace]);

  React.useEffect(() => {
    if (socket) {
      const handleUpdate = () => {
        queryClient.invalidateQueries({ queryKey: ["payments", workspaceId] });
        queryClient.invalidateQueries({
          queryKey: ["overdue-payments", workspaceId],
        });
      };

      socket.on("PAYMENT_UPDATED", handleUpdate);
      socket.on("PAYMENT_SUBMITTED", handleUpdate);

      return () => {
        socket.off("PAYMENT_UPDATED", handleUpdate);
        socket.off("PAYMENT_SUBMITTED", handleUpdate);
      };
    }
  }, [socket, workspaceId, queryClient]);

  const markPaidMutation = useMutation({
    mutationFn: async (paymentId: string) => {
      await apiFetch(
        `${API_BASE_URL}/api/workspaces/${workspaceId}/payments/${paymentId}/pay`,
        {
          method: "PUT",
          credentials: "include",
        },
      );
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["payments", workspaceId] });
      queryClient.invalidateQueries({
        queryKey: ["overdue-payments", workspaceId],
      });
    },
    onError: (e: Error) => {
      alert(e.message || "Failed to mark payment as paid");
    },
  });

  const handleMarkPaid = (paymentId: string) =>
    markPaidMutation.mutate(paymentId);

  const filteredPayments = React.useMemo(() => {
    let result = [...payments];
    if (searchQuery) {
      const lower = searchQuery.toLowerCase();
      result = result.filter(
        (p) =>
          p.lease?.tenant?.name?.toLowerCase().includes(lower) ||
          p.lease?.property?.name?.toLowerCase().includes(lower) ||
          `INV-${p.id.slice(0, 5)}`.toLowerCase().includes(lower),
      );
    }

    if (sortOrder) {
      result.sort((a, b) => {
        const idA = a.id.slice(0, 5).toUpperCase();
        const idB = b.id.slice(0, 5).toUpperCase();
        return sortOrder === "asc"
          ? idA.localeCompare(idB)
          : idB.localeCompare(idA);
      });
    }

    return result;
  }, [payments, searchQuery, sortOrder]);

  const handleSelectAll = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.checked) {
      setSelectedPayments(new Set(filteredPayments.map((p) => p.id)));
    } else {
      setSelectedPayments(new Set());
    }
  };

  const handleSelect = (id: string, checked: boolean) => {
    const newSelected = new Set(selectedPayments);
    if (checked) newSelected.add(id);
    else newSelected.delete(id);
    setSelectedPayments(newSelected);
  };

  if (isPaymentsError) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[360px] rounded-2xl border border-rose-200 dark:border-rose-900/50 bg-rose-50/60 dark:bg-rose-950/20 p-8 text-center space-y-4">
        <p className="text-base font-semibold text-rose-800 dark:text-rose-200">
          Failed to load payments
        </p>
        <p className="text-sm text-rose-700/80 dark:text-rose-300/80">
          The server could not return the payments ledger right now. Please try again.
        </p>
        <Button onClick={() => void refetchPayments()}>Retry</Button>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
          <div className="space-y-2">
            <div className="h-6 w-32 bg-slate-200 dark:bg-slate-800 rounded" />
            <div className="h-4 w-72 bg-slate-100 dark:bg-[#0D1829] rounded" />
          </div>
          <div className="flex items-center gap-2.5">
            <div className="h-9 w-24 bg-slate-200 dark:bg-slate-800 rounded-lg" />
            <div className="h-9 w-44 bg-slate-200 dark:bg-slate-800 rounded-lg" />
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1829] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800">
          {[0, 1, 2, 3].map((idx) => (
            <div key={idx} className="p-4 space-y-2.5">
              <div className="h-3 w-24 bg-slate-100 dark:bg-slate-800 rounded" />
              <div className="h-6 w-32 bg-slate-200 dark:bg-slate-800 rounded" />
              <div className="h-3 w-20 bg-slate-100 dark:bg-slate-800 rounded" />
            </div>
          ))}
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1829] overflow-hidden">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center gap-3">
            <div className="h-9 w-64 bg-slate-100 dark:bg-slate-800 rounded-lg" />
            <div className="h-9 w-36 bg-slate-100 dark:bg-slate-800 rounded-lg" />
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {[0, 1, 2, 3].map((row) => (
              <div
                key={row}
                className="px-5 py-4 flex items-center justify-between gap-4"
              >
                <div className="h-4 w-24 bg-slate-100 dark:bg-slate-800 rounded" />
                <div className="h-4 w-40 bg-slate-100 dark:bg-slate-800 rounded" />
                <div className="h-4 w-28 bg-slate-100 dark:bg-slate-800 rounded" />
                <div className="h-5 w-20 bg-slate-100 dark:bg-slate-800 rounded" />
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  const underReviewPayments = filteredPayments.filter(
    (p) => p.status === "UNDER_REVIEW",
  );
  const openReceivables = filteredPayments.filter(
    (p) => p.status === "PENDING" || p.status === "OVERDUE",
  );
  const settledPayments = filteredPayments.filter((p) => p.status === "PAID");

  const totalPending = openReceivables.reduce((sum, p) => sum + p.amount, 0);
  const totalPaid = settledPayments.reduce((sum, p) => sum + p.amount, 0);
  const underReviewTotal = underReviewPayments.reduce(
    (sum, p) => sum + p.amount,
    0,
  );
  const underReviewCount = underReviewPayments.length;
  const totalVolume = totalPaid + totalPending + underReviewTotal;
  const collectionRate =
    totalVolume > 0 ? Math.round((totalPaid / totalVolume) * 100) : 0;

  const hasActiveFilters = Boolean(searchQuery || filter);

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      {/* Page Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-[#0A192F] dark:text-slate-50">
            Payments
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Rental ledger, incoming transfer verifications, and settlement records
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          {isPropertyManager ? (
            <>
              <ExportButton
                workspaceId={workspaceId}
                type="payments"
                plan={plan}
                canManageBilling={canManageBilling}
              />
              <Button variant="primary" size="md" onClick={() => setShowForm(true)}>
                <CreditCard className="w-4 h-4" />
                Record Offline Payment
              </Button>
            </>
          ) : (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-100 dark:bg-[#13223D] border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300">
              Read-Only · Managed by Property Manager
            </span>
          )}
        </div>
      </div>

      {/* Compact 4-Column KPI Ledger Strip */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1829] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800">
        <div className="p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Total Collected
          </p>
          <p className="font-mono text-xl font-semibold tabular-nums tracking-tight text-[#0A192F] dark:text-slate-50 mt-1.5">
            ₦{formatMoney(totalPaid)}
          </p>
          <div className="mt-2 flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 dark:bg-emerald-400" />
            <span className="font-mono tabular-nums">{settledPayments.length}</span>
            <span>settled</span>
          </div>
        </div>

        <div className="p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Receivables
          </p>
          <p className="font-mono text-xl font-semibold tabular-nums tracking-tight text-[#0A192F] dark:text-slate-50 mt-1.5">
            ₦{formatMoney(totalPending)}
          </p>
          <div className="mt-2 flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
            <span className="w-1.5 h-1.5 rounded-full bg-rose-500 dark:bg-rose-400" />
            <span className="font-mono tabular-nums">{openReceivables.length}</span>
            <span>open</span>
          </div>
        </div>

        <div className="p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Awaiting Verification
          </p>
          <p className="font-mono text-xl font-semibold tabular-nums tracking-tight text-[#0A192F] dark:text-slate-50 mt-1.5">
            ₦{formatMoney(underReviewTotal)}
          </p>
          <div className="mt-2 flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
            <span className="w-1.5 h-1.5 rounded-full bg-amber-500 dark:bg-amber-400" />
            <span className="font-mono tabular-nums">{underReviewCount}</span>
            <span>in queue</span>
          </div>
        </div>

        <div className="p-4 flex flex-col justify-between">
          <div>
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Collection Rate
            </p>
            <p className="font-mono text-xl font-semibold tabular-nums tracking-tight text-[#0A192F] dark:text-slate-50 mt-1.5">
              {collectionRate}%
            </p>
          </div>
          <div className="mt-2.5">
            <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-[#13223D] overflow-hidden">
              <div
                className="h-full bg-[#0066FF] dark:bg-[#3B82F6] transition-all duration-300"
                style={{ width: `${collectionRate}%` }}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Landlord Approval Banner for Pending Bank Changes */}
      {!isPropertyManager && (
        <BankChangeRequestBanner workspaceId={workspaceId} />
      )}

      {/* Rent Collection Account Strip */}
      {isPropertyManager ? (
        <div className="rounded-xl border border-[#BFDBFE] dark:border-[#3B82F6]/30 bg-[#EFF6FF]/60 dark:bg-[#0D1829] px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-[#0A192F] dark:bg-[#0066FF] text-white flex items-center justify-center shrink-0">
              <Landmark className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <span className="text-xs font-semibold uppercase tracking-wider text-[#0052CC] dark:text-[#60A5FA]">
                Per-Landlord Rent Accounts
              </span>
              <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                Rent payment bank accounts are configured individually per landlord. Changes to an existing landlord&apos;s bank require that landlord&apos;s approval.
              </p>
            </div>
          </div>
          {onManageOwners ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onManageOwners}
              className="shrink-0"
            >
              <Settings2 className="w-3.5 h-3.5" />
              Manage Landlord Accounts
            </Button>
          ) : null}
        </div>
      ) : (
        workspaceBank !== undefined && (
          workspaceBank?.accountNumber ? (
            <div className="rounded-xl border border-[#BFDBFE] dark:border-[#3B82F6]/30 bg-[#EFF6FF]/60 dark:bg-[#0D1829] px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start sm:items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-lg bg-[#0A192F] dark:bg-[#0066FF] text-white flex items-center justify-center shrink-0">
                  <Landmark className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                    <span className="text-xs font-semibold uppercase tracking-wider text-[#0052CC] dark:text-[#60A5FA]">
                      Rent Collection Account
                    </span>
                    <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-white/80 dark:bg-[#13223D] border border-[#BFDBFE] dark:border-[#3B82F6]/30 text-[10px] font-medium text-slate-600 dark:text-slate-300">
                      Managed by Property Manager
                    </span>
                    <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                      {resolveBankName(workspaceBank.bankCode)}
                    </span>
                    <span className="inline-flex items-center gap-1.5 font-mono text-sm font-semibold tabular-nums text-[#0A192F] dark:text-slate-50">
                      {workspaceBank.accountNumber}
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard.writeText(
                            workspaceBank.accountNumber || "",
                          );
                          setCopiedBankAccount(true);
                          setTimeout(() => setCopiedBankAccount(false), 1800);
                        }}
                        className="p-1 rounded hover:bg-[#BFDBFE]/50 dark:hover:bg-[#13223D] text-slate-500 hover:text-[#0066FF] dark:text-slate-400 dark:hover:text-[#60A5FA] transition-colors cursor-pointer"
                        aria-label="Copy rent collection account number"
                        title="Copy account number"
                      >
                        {copiedBankAccount ? (
                          <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </span>
                    {workspaceBank.accountName && (
                      <span className="text-xs font-medium text-slate-700 dark:text-slate-200 truncate">
                        · {workspaceBank.accountName}
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    Account tenants transfer rent into · Managed by your Property Manager.
                  </p>
                </div>
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-[#0D1829] px-4 py-3 flex items-center gap-3">
              <div className="w-9 h-9 rounded-lg bg-slate-100 dark:bg-[#13223D] text-slate-500 dark:text-slate-400 flex items-center justify-center shrink-0">
                <Landmark className="w-4 h-4" />
              </div>
              <div>
                <p className="text-sm font-semibold text-[#0A192F] dark:text-slate-50">
                  Rent Collection Account
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Your Property Manager has not configured a rent payment bank account yet.
                </p>
              </div>
            </div>
          )
        )
      )}

      {/* Pending Verification Action Queue */}
      {underReviewCount > 0 && isPropertyManager && (
        <section
          aria-label="Pending Verification Queue"
          className="rounded-xl border border-amber-300/80 dark:border-amber-800/60 bg-white dark:bg-[#0D1829] overflow-hidden"
        >
          <div className="bg-amber-50/70 dark:bg-amber-950/30 border-b border-amber-200/70 dark:border-amber-900/40 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-amber-500" />
              <h3 className="text-sm font-semibold text-[#0A192F] dark:text-slate-50">
                Pending Verification
              </h3>
              <span className="font-mono text-xs font-semibold tabular-nums px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-200 dark:bg-amber-950/70 dark:text-amber-300 dark:border-amber-800">
                {underReviewCount}
              </span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Verify transfer receipts before settling tenant invoices
            </p>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {underReviewPayments.map((p) => {
              const pendingTx = p.transactions?.find(
                (t: PaymentTransaction) => t.status === "PENDING",
              );
              const tenantName = p.lease?.tenant?.name || "Unknown Tenant";
              const tenantInitial = tenantName.charAt(0).toUpperCase();

              return (
                <div
                  key={p.id}
                  className="px-4 py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-slate-50/80 dark:hover:bg-[#13223D]/40 transition-colors"
                >
                  {/* Tenant & Property */}
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-8 h-8 rounded-md bg-[#EFF6FF] dark:bg-[#0066FF]/20 border border-[#BFDBFE] dark:border-[#3B82F6]/30 flex items-center justify-center text-xs font-semibold text-[#0052CC] dark:text-[#60A5FA] shrink-0">
                      {tenantInitial}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-semibold text-[#0A192F] dark:text-slate-50 truncate">
                          {tenantName}
                        </span>
                        <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 bg-slate-100 dark:bg-[#13223D] px-1.5 py-0.5 rounded">
                          INV-{p.id.slice(0, 5).toUpperCase()}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1 mt-0.5 truncate">
                        <Building className="w-3 h-3 shrink-0" />
                        <span>{p.lease?.property?.name || "Unassigned property"}</span>
                      </p>
                    </div>
                  </div>

                  {/* Financial Breakdown + Actions */}
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between lg:justify-end gap-4">
                    <div className="flex items-center gap-4 flex-wrap">
                      <div>
                        <span className="block text-[10px] font-medium uppercase tracking-wider text-slate-400 dark:text-slate-500">
                          Total Invoice
                        </span>
                        <span className="font-mono text-sm font-semibold tabular-nums text-[#0A192F] dark:text-slate-50">
                          ₦{formatMoney(p.amount)}
                        </span>
                      </div>

                      {pendingTx ? (
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="inline-flex items-center px-2 py-1 rounded-md bg-amber-50 text-amber-800 border border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800 font-mono text-xs font-medium tabular-nums">
                            Claiming: ₦{formatMoney(pendingTx.amount)}
                          </span>
                          {p.amountPaid && p.amountPaid > 0 ? (
                            <span className="font-mono text-[11px] text-emerald-700 dark:text-emerald-400">
                              Paid: ₦{formatMoney(p.amountPaid)}
                            </span>
                          ) : null}
                          {p.amountPaid &&
                          p.amountPaid > 0 &&
                          pendingTx.amount + p.amountPaid === p.amount ? (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-400 dark:border-emerald-800 text-[10px] font-medium">
                              Completes Balance
                            </span>
                          ) : (
                            p.balancePromise && (
                              <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                                Promise: {new Date(p.balancePromise).toLocaleDateString()}
                              </span>
                            )
                          )}
                        </div>
                      ) : p.amountPaid &&
                        p.amountPaid > 0 &&
                        p.amountPaid < p.amount ? (
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="inline-flex items-center px-2 py-1 rounded-md bg-amber-50 text-amber-800 border border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800 font-mono text-xs font-medium tabular-nums">
                            Partial: ₦{formatMoney(p.amountPaid)}
                          </span>
                          <span className="inline-flex items-center px-2 py-1 rounded-md bg-slate-100 text-slate-700 border border-slate-200 dark:bg-[#13223D] dark:text-slate-300 dark:border-slate-700 font-mono text-xs font-medium tabular-nums">
                            Balance: ₦{formatMoney(p.amount - p.amountPaid)}
                          </span>
                          {p.balancePromise && (
                            <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                              Promise: {new Date(p.balancePromise).toLocaleDateString()}
                            </span>
                          )}
                        </div>
                      ) : null}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {p.proofUrl && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => setProofViewPayment(p)}
                        >
                          <Eye className="w-3.5 h-3.5" />
                          View Proof
                        </Button>
                      )}
                      <Button
                        type="button"
                        variant="accent"
                        size="sm"
                        onClick={() => setReviewingPayment(p)}
                      >
                        <FileCheck className="w-3.5 h-3.5" />
                        Review Pay
                      </Button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {showForm && isPropertyManager && (
        <div className="animate-in fade-in duration-150">
          <PaymentForm
            workspaceId={workspaceId}
            leases={leases}
            canManageBilling={canManageBilling}
            onComplete={() => setShowForm(false)}
          />
        </div>
      )}

      {/* Unified Ledger Sheet */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1829] overflow-hidden">
        {/* Embedded Toolbar */}
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 flex-wrap flex-1">
            <div className="relative w-full sm:w-64">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                aria-label="Search payments"
                placeholder="Search payments..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full h-9 pl-9 pr-8 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#060B19] text-sm text-[#0A192F] dark:text-slate-100 placeholder:text-slate-400 transition-colors"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  aria-label="Clear search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-[#0A192F] dark:hover:text-slate-200 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="relative">
              <select
                value={filter}
                onChange={(e) => {
                  setFilter(e.target.value);
                  setPage(1);
                }}
                aria-label="Filter payments by status"
                className="h-9 pl-3 pr-8 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#060B19] text-sm font-medium text-[#0A192F] dark:text-slate-200 appearance-none cursor-pointer hover:border-slate-300 dark:hover:border-slate-700 transition-colors"
              >
                <option value="">All Status</option>
                <option value="PENDING">Pending</option>
                <option value="UNDER_REVIEW">Under Review</option>
                <option value="PARTIALLY_PAID">Partially Paid</option>
                <option value="PAID">Paid</option>
                <option value="OVERDUE">Overdue</option>
              </select>
              <ChevronDown className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            </div>
          </div>

          <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
            {selectedPayments.size > 0 && (
              <div className="flex items-center gap-2 px-2.5 py-1 rounded-md bg-[#EFF6FF] dark:bg-[#0066FF]/15 text-[#0A192F] dark:text-slate-100 border border-[#BFDBFE] dark:border-[#3B82F6]/30">
                <span className="font-mono font-medium tabular-nums">
                  {selectedPayments.size}
                </span>
                <span>selected</span>
                <button
                  type="button"
                  onClick={() => setSelectedPayments(new Set())}
                  className="text-[#0066FF] dark:text-[#60A5FA] hover:underline cursor-pointer"
                >
                  Clear
                </button>
              </div>
            )}
            <span className="font-mono tabular-nums">
              {filteredPayments.length}{" "}
              {filteredPayments.length === 1 ? "entry" : "entries"}
            </span>
          </div>
        </div>

        {/* Table or Empty State */}
        {filteredPayments.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 px-4 text-center">
            <div className="w-11 h-11 rounded-lg bg-[#EFF6FF] dark:bg-[#13223D] border border-[#BFDBFE] dark:border-slate-700 flex items-center justify-center mb-3.5">
              <Wallet className="w-5 h-5 text-[#0066FF] dark:text-[#60A5FA]" />
            </div>
            <h4 className="text-sm font-semibold text-[#0A192F] dark:text-slate-50">
              {hasActiveFilters
                ? "No matching payments"
                : "No payment records yet"}
            </h4>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-sm">
              {hasActiveFilters
                ? "No ledger entries matched your current search or status filter."
                : isPropertyManager
                  ? "Record an offline payment to initialize your property ledger."
                  : "Payments will appear here once rent invoices are issued."}
            </p>
            <div className="mt-4 flex items-center gap-2">
              {hasActiveFilters ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setSearchQuery("");
                    setFilter("");
                    setPage(1);
                  }}
                >
                  Reset filters
                </Button>
              ) : (
                isPropertyManager && (
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    onClick={() => setShowForm(true)}
                  >
                    <CreditCard className="w-3.5 h-3.5" />
                    Record Offline Payment
                  </Button>
                )
              )}
            </div>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="bg-slate-50/80 dark:bg-[#0A1324] border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    <th className="text-left py-3 px-4">
                      <div className="flex items-center gap-2.5">
                        <input
                          type="checkbox"
                          aria-label="Select all visible payments"
                          checked={
                            filteredPayments.length > 0 &&
                            selectedPayments.size === filteredPayments.length
                          }
                          onChange={handleSelectAll}
                          className="rounded border-slate-300 dark:border-slate-700 bg-white dark:bg-[#060B19] accent-[#0066FF] cursor-pointer"
                        />
                        <span>Payment ID</span>
                        <button
                          type="button"
                          onClick={() =>
                            setSortOrder((prev) =>
                              prev === "asc" ? "desc" : "asc",
                            )
                          }
                          aria-label="Sort by Payment ID"
                          className="p-0.5 rounded hover:bg-slate-200/60 dark:hover:bg-[#13223D] cursor-pointer"
                        >
                          <ArrowUpDown
                            className={`w-3 h-3 transition-colors ${
                              sortOrder
                                ? "text-[#0066FF] dark:text-[#60A5FA]"
                                : "text-slate-400"
                            }`}
                          />
                        </button>
                      </div>
                    </th>
                    <th className="text-left py-3 px-4">Customer</th>
                    <th className="text-left py-3 px-4">Amount</th>
                    <th className="text-left py-3 px-4">Method</th>
                    <th className="text-left py-3 px-4">Due Date</th>
                    <th className="text-left py-3 px-4">Status</th>
                    <th className="text-right py-3 px-4">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {filteredPayments.map((p) => {
                    const statusConfig = getStatusConfig(p.status);
                    const paymentMethod = p.paymentMethod || "Direct Transfer";
                    const tenantName = p.lease?.tenant?.name || "Unknown";

                    return (
                      <tr
                        key={p.id}
                        className="group hover:bg-slate-50/80 dark:hover:bg-[#13223D]/40 transition-colors"
                      >
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <div className="flex items-center gap-2.5">
                            <input
                              type="checkbox"
                              aria-label={`Select invoice INV-${p.id.slice(0, 5).toUpperCase()}`}
                              checked={selectedPayments.has(p.id)}
                              onChange={(e) =>
                                handleSelect(p.id, e.target.checked)
                              }
                              className="rounded border-slate-300 dark:border-slate-700 bg-white dark:bg-[#060B19] accent-[#0066FF] cursor-pointer"
                            />
                            <span className="font-mono text-xs font-medium text-slate-700 dark:text-slate-300">
                              INV-{p.id.slice(0, 5).toUpperCase()}
                            </span>
                          </div>
                        </td>

                        <td className="py-3.5 px-4">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="w-7 h-7 rounded-md bg-slate-100 dark:bg-[#13223D] border border-slate-200 dark:border-slate-700 flex items-center justify-center text-xs font-semibold text-[#0A192F] dark:text-slate-200 shrink-0">
                              {tenantName.charAt(0).toUpperCase()}
                            </div>
                            <div className="min-w-0">
                              <span className="block font-medium text-[#0A192F] dark:text-slate-50 whitespace-nowrap">
                                {tenantName}
                              </span>
                              {p.lease?.property?.name && (
                                <span className="block text-xs text-slate-500 dark:text-slate-400 truncate max-w-[200px]">
                                  {p.lease.property.name}
                                </span>
                              )}
                            </div>
                          </div>
                        </td>

                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <div>
                            <span className="font-mono text-sm font-semibold tabular-nums text-[#0A192F] dark:text-slate-50">
                              ₦{formatMoney(p.amount)}
                            </span>
                            {p.amountPaid &&
                            p.amountPaid > 0 &&
                            p.amountPaid < p.amount ? (
                              <span className="block font-mono text-[11px] tabular-nums text-emerald-700 dark:text-emerald-400 mt-0.5">
                                Paid ₦{formatMoney(p.amountPaid)}
                              </span>
                            ) : null}
                          </div>
                        </td>

                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <span className="inline-flex items-center px-2 py-0.5 rounded bg-slate-100 dark:bg-[#13223D] text-xs font-medium text-slate-700 dark:text-slate-300">
                            {paymentMethod}
                          </span>
                        </td>

                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <div className="tabular-nums">
                            <span className="block text-xs font-medium text-[#0A192F] dark:text-slate-200">
                              {new Date(p.dueDate).toLocaleDateString(
                                undefined,
                                {
                                  day: "numeric",
                                  month: "short",
                                  year: "numeric",
                                },
                              )}
                            </span>
                            <span className="block text-[11px] font-mono text-slate-400 dark:text-slate-500">
                              {new Date(p.dueDate).toLocaleTimeString(
                                undefined,
                                {
                                  hour: "2-digit",
                                  minute: "2-digit",
                                },
                              )}
                            </span>
                          </div>
                        </td>

                        <td className="py-3.5 px-4">
                          <div className="flex flex-col gap-1 items-start">
                            <span
                              className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-xs font-medium whitespace-nowrap ${statusConfig.badgeClass}`}
                            >
                              <span
                                className={`w-1.5 h-1.5 rounded-full ${statusConfig.dotClass}`}
                              />
                              {statusConfig.label}
                            </span>

                            {(p.status === "PENDING" || p.status === "OVERDUE") &&
                              p.rejectionReason && (
                                <span
                                  className="text-[11px] text-rose-600 dark:text-rose-400 leading-tight max-w-[160px] truncate"
                                  title={`Rejected: ${p.rejectionReason}`}
                                >
                                  Rejected: {p.rejectionReason}
                                </span>
                              )}

                            {p.balancePromise &&
                              (p.status === "UNDER_REVIEW" ||
                                p.status === "PARTIALLY_PAID") && (
                                <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                                  Promise:{" "}
                                  {new Date(
                                    p.balancePromise,
                                  ).toLocaleDateString()}
                                </span>
                              )}
                          </div>
                        </td>

                        <td className="py-3.5 px-4 text-right whitespace-nowrap">
                          <div className="flex items-center justify-end gap-1">
                            {(p.status === "PENDING" ||
                              p.status === "OVERDUE" ||
                              p.status === "PARTIALLY_PAID") &&
                              isPropertyManager && (
                                <>
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    onClick={() => setPartialPaymentView(p)}
                                    title="Partial Pay"
                                    aria-label="Record partial payment"
                                    className="hover:text-amber-600 dark:hover:text-amber-400"
                                  >
                                    <CreditCard className="w-4 h-4" />
                                  </Button>
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    onClick={() => handleMarkPaid(p.id)}
                                    title="Approve / Mark Settled"
                                    aria-label="Mark payment as paid"
                                    className="hover:text-emerald-700 dark:hover:text-emerald-400"
                                  >
                                    <CheckCircle2 className="w-4 h-4" />
                                  </Button>
                                </>
                              )}

                            {p.status === "UNDER_REVIEW" && isPropertyManager && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                onClick={() => setReviewingPayment(p)}
                                title="Review Offline Payment"
                                aria-label="Review offline payment"
                                className="text-[#0066FF] hover:text-[#0052CC] hover:bg-[#EFF6FF] dark:text-[#60A5FA] dark:hover:bg-[#0066FF]/15"
                              >
                                <FileCheck className="w-4 h-4" />
                              </Button>
                            )}

                            {p.status === "PAID" && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                onClick={() => setReceiptViewPayment(p)}
                                title="View Receipt"
                                aria-label="View receipt"
                              >
                                <Printer className="w-4 h-4" />
                              </Button>
                            )}

                            {p.proofUrl && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                onClick={() => setProofViewPayment(p)}
                                title="View Proof of Payment"
                                aria-label="View proof of payment"
                              >
                                <Eye className="w-4 h-4" />
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {totalPages > 1 && (
              <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0A1324]">
                <p className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  Page {page} of {totalPages}
                </p>

                <div className="flex items-center gap-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    onClick={() => setPage(1)}
                    disabled={page === 1}
                    aria-label="First page"
                  >
                    <ChevronsLeft className="w-4 h-4" />
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    disabled={page === 1}
                    aria-label="Previous page"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </Button>

                  {(() => {
                    const pages: number[] = [];
                    const maxVisible = 5;
                    let start = Math.max(1, page - Math.floor(maxVisible / 2));
                    const end = Math.min(totalPages, start + maxVisible - 1);
                    start = Math.max(1, end - maxVisible + 1);

                    if (start > 1) {
                      pages.push(1);
                      if (start > 2) pages.push(-1);
                    }
                    for (let i = start; i <= end; i++) pages.push(i);
                    if (end < totalPages) {
                      if (end < totalPages - 1) pages.push(-2);
                      pages.push(totalPages);
                    }

                    return pages.map((p) =>
                      p < 0 ? (
                        <span
                          key={`ellipsis-${p}`}
                          className="text-slate-400 px-1 text-xs font-mono"
                        >
                          ...
                        </span>
                      ) : (
                        <Button
                          key={p}
                          type="button"
                          variant={page === p ? "primary" : "ghost"}
                          size="icon"
                          onClick={() => setPage(p)}
                          className="font-mono text-xs tabular-nums"
                        >
                          {p}
                        </Button>
                      ),
                    );
                  })()}

                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    disabled={page === totalPages}
                    aria-label="Next page"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    onClick={() => setPage(totalPages)}
                    disabled={page === totalPages}
                    aria-label="Last page"
                  >
                    <ChevronsRight className="w-4 h-4" />
                  </Button>
                </div>

                <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#060B19] rounded-md px-2.5 py-1">
                  15 / page
                </span>
              </div>
            )}
          </>
        )}
      </div>

      {/* Proof Viewer Modal */}
      {proofViewPayment && (
        <ProofViewerModal
          payment={proofViewPayment}
          receivingAccount={workspaceBank || undefined}
          onClose={() => setProofViewPayment(null)}
        />
      )}

      {/* Review Modal */}
      {reviewingPayment && (
        <ReviewPaymentModal
          payment={reviewingPayment}
          workspaceId={workspaceId}
          onClose={() => setReviewingPayment(null)}
          onComplete={() => setReviewingPayment(null)}
        />
      )}

      {/* Receipt Modal */}
      {receiptViewPayment && (
        <ReceiptModal
          payment={receiptViewPayment}
          receivingAccount={workspaceBank || undefined}
          onClose={() => setReceiptViewPayment(null)}
        />
      )}

      {/* Partial Payment Modal */}
      {partialPaymentView && (
        <PartialPaymentModal
          payment={partialPaymentView}
          workspaceId={workspaceId}
          onClose={() => setPartialPaymentView(null)}
          onComplete={() => setPartialPaymentView(null)}
        />
      )}
    </div>
  );
}
