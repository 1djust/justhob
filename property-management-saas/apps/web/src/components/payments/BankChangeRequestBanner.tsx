"use client";

import * as React from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Landmark, CheckCircle2, XCircle, ArrowRight, ShieldAlert } from "lucide-react";
import { toast } from "sonner";
import { apiFetch, API_BASE_URL } from "@/lib/api";
import { useRealtime } from "@/components/providers/RealtimeProvider";
import { Button } from "@/components/shared/Button";
import { resolveBankName } from "@/lib/nigerian-banks";

export interface BankAccountChangeRequest {
  id: string;
  workspaceId: string;
  landlordId: string;
  currentBankCode?: string | null;
  currentAccountNumber?: string | null;
  currentAccountName?: string | null;
  proposedBankCode: string;
  proposedAccountNumber: string;
  proposedAccountName: string;
  reason?: string | null;
  status: "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED";
  rejectionReason?: string | null;
  createdAt: string;
  requestedBy?: { id: string; name?: string | null; email: string } | null;
}

interface BankChangeRequestBannerProps {
  workspaceId: string;
  onResolved?: () => void;
}

export function BankChangeRequestBanner({
  workspaceId,
  onResolved,
}: BankChangeRequestBannerProps) {
  const queryClient = useQueryClient();
  const { socket, joinWorkspace } = useRealtime();
  const [rejectingId, setRejectingId] = React.useState<string | null>(null);
  const [rejectionReason, setRejectionReason] = React.useState("");

  React.useEffect(() => {
    if (workspaceId) {
      joinWorkspace(workspaceId);
    }
  }, [workspaceId, joinWorkspace]);

  const { data: requests = [] } = useQuery<BankAccountChangeRequest[]>({
    queryKey: ["bank-change-requests", workspaceId],
    queryFn: async () => {
      const data = await apiFetch(
        `${API_BASE_URL}/api/workspaces/${workspaceId}/bank-change-requests`,
        { credentials: "include" },
      );
      return (data.requests || []) as BankAccountChangeRequest[];
    },
    enabled: !!workspaceId,
  });

  React.useEffect(() => {
    if (!socket || !workspaceId) return;
    const handleRefresh = () => {
      queryClient.invalidateQueries({
        queryKey: ["bank-change-requests", workspaceId],
      });
      queryClient.invalidateQueries({
        queryKey: ["workspace-bank", workspaceId],
      });
    };
    socket.on("BANK_CHANGE_REQUESTED", handleRefresh);
    socket.on("BANK_CHANGE_RESOLVED", handleRefresh);
    return () => {
      socket.off("BANK_CHANGE_REQUESTED", handleRefresh);
      socket.off("BANK_CHANGE_RESOLVED", handleRefresh);
    };
  }, [socket, workspaceId, queryClient]);

  const approveMutation = useMutation({
    mutationFn: async (requestId: string) => {
      return await apiFetch(
        `${API_BASE_URL}/api/workspaces/${workspaceId}/bank-change-requests/${requestId}/approve`,
        {
          method: "POST",
          credentials: "include",
        },
      );
    },
    onSuccess: () => {
      toast.success(
        "Bank account change approved. Tenants now see the updated account.",
      );
      queryClient.invalidateQueries({
        queryKey: ["bank-change-requests", workspaceId],
      });
      queryClient.invalidateQueries({
        queryKey: ["workspace-bank", workspaceId],
      });
      onResolved?.();
    },
    onError: (err: Error) => {
      toast.error(err.message || "Failed to approve bank account change");
    },
  });

  const rejectMutation = useMutation({
    mutationFn: async ({
      requestId,
      reason,
    }: {
      requestId: string;
      reason?: string;
    }) => {
      return await apiFetch(
        `${API_BASE_URL}/api/workspaces/${workspaceId}/bank-change-requests/${requestId}/reject`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ rejectionReason: reason || undefined }),
          credentials: "include",
        },
      );
    },
    onSuccess: () => {
      toast.info(
        "Bank account change rejected. Your current account remains active.",
      );
      setRejectingId(null);
      setRejectionReason("");
      queryClient.invalidateQueries({
        queryKey: ["bank-change-requests", workspaceId],
      });
      onResolved?.();
    },
    onError: (err: Error) => {
      toast.error(err.message || "Failed to reject bank account change");
    },
  });

  const pendingRequests = requests.filter((r) => r.status === "PENDING");
  if (pendingRequests.length === 0) return null;

  return (
    <div className="space-y-3">
      {pendingRequests.map((req) => {
        const requesterLabel =
          req.requestedBy?.name?.trim() ||
          req.requestedBy?.email ||
          "Your Property Manager";
        const isRejecting = rejectingId === req.id;

        return (
          <div
            key={req.id}
            className="rounded-xl border border-amber-300 dark:border-amber-800/70 bg-white dark:bg-[#0D1829] overflow-hidden shadow-sm"
          >
            <div className="bg-amber-50/90 dark:bg-amber-950/35 border-b border-amber-200/80 dark:border-amber-900/50 px-5 py-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                <span className="text-sm font-semibold text-[#0A192F] dark:text-slate-50">
                  Bank Account Change Approval Required
                </span>
              </div>
              <span className="text-xs text-slate-600 dark:text-slate-400">
                Requested by <strong className="text-[#0A192F] dark:text-slate-200">{requesterLabel}</strong> ·{" "}
                {new Date(req.createdAt).toLocaleDateString()}
              </span>
            </div>

            <div className="p-5 space-y-4">
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Review carefully before approving. Tenants will continue transferring rent to your{" "}
                <span className="font-semibold text-[#0A192F] dark:text-slate-200">
                  Current Active Account
                </span>{" "}
                until you approve this change.
              </p>

              <div className="grid grid-cols-1 md:grid-cols-[1fr_auto_1fr] gap-3 items-center">
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-[#081021] p-3.5">
                  <span className="block text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Current Active Account
                  </span>
                  <p className="font-mono text-sm font-bold tabular-nums text-[#0A192F] dark:text-slate-100 mt-1">
                    {req.currentAccountNumber || "—"}
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                    {resolveBankName(req.currentBankCode)}
                    {req.currentAccountName ? ` · ${req.currentAccountName}` : ""}
                  </p>
                </div>

                <div className="hidden md:flex items-center justify-center text-slate-400">
                  <ArrowRight className="w-4 h-4" />
                </div>

                <div className="rounded-lg border border-[#BFDBFE] dark:border-[#3B82F6]/40 bg-[#EFF6FF]/70 dark:bg-[#0066FF]/10 p-3.5">
                  <span className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#0052CC] dark:text-[#60A5FA]">
                    <Landmark className="w-3 h-3" />
                    Proposed New Account
                  </span>
                  <p className="font-mono text-sm font-bold tabular-nums text-[#0A192F] dark:text-white mt-1">
                    {req.proposedAccountNumber}
                  </p>
                  <p className="text-xs font-medium text-slate-700 dark:text-slate-200 mt-0.5">
                    {resolveBankName(req.proposedBankCode)} · {req.proposedAccountName}
                  </p>
                </div>
              </div>

              {req.reason && (
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-[#081021] px-3.5 py-2.5 text-xs text-slate-600 dark:text-slate-300">
                  <span className="font-semibold text-[#0A192F] dark:text-slate-100 mr-1.5">
                    Manager Reason:
                  </span>
                  {req.reason}
                </div>
              )}

              {isRejecting ? (
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-1">
                  <input
                    type="text"
                    value={rejectionReason}
                    onChange={(e) => setRejectionReason(e.target.value)}
                    placeholder="Optional reason for rejecting..."
                    className="flex-1 px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#060B19] text-[#0A192F] dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#0066FF]"
                  />
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setRejectingId(null);
                        setRejectionReason("");
                      }}
                    >
                      Cancel
                    </Button>
                    <Button
                      type="button"
                      variant="danger"
                      size="sm"
                      isLoading={rejectMutation.isPending}
                      onClick={() =>
                        rejectMutation.mutate({
                          requestId: req.id,
                          reason: rejectionReason.trim(),
                        })
                      }
                    >
                      Confirm Reject
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={approveMutation.isPending}
                    onClick={() => setRejectingId(req.id)}
                  >
                    <XCircle className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" />
                    Reject
                  </Button>
                  <Button
                    type="button"
                    variant="accent"
                    size="sm"
                    isLoading={approveMutation.isPending}
                    onClick={() => approveMutation.mutate(req.id)}
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Approve Change
                  </Button>
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
