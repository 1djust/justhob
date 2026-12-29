"use client";

import * as React from "react";
import {
  UserPlus,
  Trash2,
  Building2,
  Mail,
  CheckCircle2,
  AlertCircle,
  CreditCard,
  ChevronRight,
  Search,
  MoreVertical,
  Banknote,
  Landmark,
  X,
  Send,
  Settings2,
} from "lucide-react";
import { apiFetch, API_BASE_URL } from "@/lib/api";
import { toast } from "sonner";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "../shared/Button";
import {
  NIGERIAN_BANKS,
  normalizeBankCode,
  resolveBankName,
} from "@/lib/nigerian-banks";

interface OwnerManagementProps {
  workspaceId: string;
}

interface PendingBankChange {
  id: string;
  proposedBankCode: string;
  proposedAccountNumber: string;
  proposedAccountName: string;
  reason?: string | null;
  createdAt: string;
}

interface BankChangeHistoryItem {
  id: string;
  proposedBankCode: string;
  proposedAccountNumber: string;
  proposedAccountName: string;
  reason?: string | null;
  status: string;
  rejectionReason?: string | null;
  createdAt: string;
  respondedAt?: string | null;
}

interface OwnerPropertySummary {
  id: string;
  name: string;
  address?: string;
  unitInfo?: string;
}

interface Owner {
  id: string;
  name: string;
  email: string;
  address?: string | null;
  occupation?: string | null;
  payoutStrategy: string;
  accountName?: string;
  accountNumber?: string;
  bankCode?: string;
  assignedProperties?: OwnerPropertySummary[];
  pendingBankChange?: PendingBankChange | null;
  bankChangeHistory?: BankChangeHistoryItem[];
  status?: "PENDING" | "ACTIVE";
  inviteAccepted?: boolean;
}

export function OwnerManagement({ workspaceId }: OwnerManagementProps) {
  const queryClient = useQueryClient();
  const [showForm, setShowForm] = React.useState(false);
  const [ownerToDelete, setOwnerToDelete] = React.useState<Owner | null>(null);
  const [editingOwner, setEditingOwner] = React.useState<Owner | null>(null);

  const {
    data: owners = [],
    isLoading: loading,
    isError: isOwnersError,
    refetch: refetchOwners,
  } = useQuery<Owner[]>({
    queryKey: ["owners", workspaceId],
    queryFn: async () => {
      const data = await apiFetch(
        `${API_BASE_URL}/api/workspaces/${workspaceId}/owners`,
        {
          credentials: "include",
        },
      );
      return data.owners || [];
    },
    enabled: !!workspaceId,
  });

  const removeOwnerMutation = useMutation({
    mutationFn: async (ownerId: string) => {
      await apiFetch(
        `${API_BASE_URL}/api/workspaces/${workspaceId}/owners/${ownerId}`,
        {
          method: "DELETE",
          credentials: "include",
        },
      );
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["owners", workspaceId] });
      setOwnerToDelete(null);
    },
    onError: (e: Error) => {
      console.error(e);
      alert("Failed to remove owner.");
      setOwnerToDelete(null);
    },
  });

  const [resendingOwnerId, setResendingOwnerId] = React.useState<string | null>(null);
  const [cooldowns, setCooldowns] = React.useState<Record<string, number>>({});

  React.useEffect(() => {
    const timer = setInterval(() => {
      setCooldowns((prev) => {
        let changed = false;
        const next: Record<string, number> = {};
        for (const [id, count] of Object.entries(prev)) {
          if (count > 1) {
            next[id] = count - 1;
            changed = true;
          } else {
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const resendInviteMutation = useMutation({
    mutationFn: async (ownerId: string) => {
      setResendingOwnerId(ownerId);
      return await apiFetch(
        `${API_BASE_URL}/api/workspaces/${workspaceId}/owners/${ownerId}/resend-invite`,
        {
          method: "POST",
          credentials: "include",
        },
      );
    },
    onSuccess: (data: any, ownerId: string) => {
      toast.success(data?.message || "Invitation email resent successfully!");
      setCooldowns((prev) => ({ ...prev, [ownerId]: 60 }));
      queryClient.invalidateQueries({ queryKey: ["owners", workspaceId] });
    },
    onError: (err: any) => {
      toast.error(err?.message || "Failed to resend invitation.");
    },
    onSettled: () => {
      setResendingOwnerId(null);
    },
  });

  const cancelBankChangeMutation = useMutation({
    mutationFn: async (requestId: string) => {
      await apiFetch(
        `${API_BASE_URL}/api/workspaces/${workspaceId}/bank-change-requests/${requestId}/cancel`,
        {
          method: "POST",
          credentials: "include",
        },
      );
    },
    onSuccess: () => {
      toast.success("Pending bank account change request cancelled.");
      queryClient.invalidateQueries({ queryKey: ["owners", workspaceId] });
    },
    onError: (err: Error) => {
      toast.error(err.message || "Failed to cancel change request");
    },
  });

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[400px] space-y-4">
        <div className="w-8 h-8 border-4 border-zinc-200 border-t-zinc-900 rounded-full animate-spin"></div>
        <p className="text-sm font-medium text-zinc-500">
          Retrieving owners...
        </p>
      </div>
    );
  }

  if (isOwnersError) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[360px] rounded-2xl border border-rose-200 dark:border-rose-900/50 bg-rose-50/60 dark:bg-rose-950/20 p-8 text-center space-y-4">
        <p className="text-base font-semibold text-rose-800 dark:text-rose-200">
          Failed to load owners
        </p>
        <p className="text-sm text-rose-700/80 dark:text-rose-300/80">
          The server could not return owner records right now. Please try again.
        </p>
        <Button onClick={() => void refetchOwners()}>Retry</Button>
      </div>
    );
  }

  return (
    <div className="animate-in fade-in slide-in-from-bottom-4 duration-700">
      <div className="flex justify-between items-center mb-10 pb-6 border-b border-zinc-100 dark:border-zinc-800">
        <div>
          <h3 className="text-2xl font-bold tracking-tight bg-gradient-to-r from-zinc-900 to-zinc-500 dark:from-zinc-50 dark:to-zinc-400 bg-clip-text text-transparent">
            Landlords
          </h3>
          <p className="text-sm text-zinc-500 mt-1">
            Manage property owners and payout configurations
          </p>
        </div>
        <Button onClick={() => setShowForm(true)}>
          <UserPlus className="w-4 h-4" /> Add Owner
        </Button>
      </div>

      {showForm && (
        <AddOwnerForm
          workspaceId={workspaceId}
          onComplete={() => setShowForm(false)}
        />
      )}

      {ownerToDelete && (
        <ConfirmDeleteModal
          ownerName={ownerToDelete.name}
          onConfirm={() => {
            removeOwnerMutation.mutate(ownerToDelete.id);
          }}
          onCancel={() => setOwnerToDelete(null)}
          isPending={removeOwnerMutation.isPending}
        />
      )}

      {editingOwner && (
        <EditOwnerModal
          owner={editingOwner}
          workspaceId={workspaceId}
          onClose={() => setEditingOwner(null)}
          onSuccess={() => {
            setEditingOwner(null);
            queryClient.invalidateQueries({
              queryKey: ["owners", workspaceId],
            });
          }}
        />
      )}

      {owners.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-24 border-2 border-dashed border-zinc-200 dark:border-zinc-800 rounded-[2.5rem] bg-zinc-50/50 dark:bg-zinc-900/30">
          <Landmark className="w-12 h-12 text-zinc-300 mb-4" />
          <p className="text-zinc-500 font-bold text-center px-4 tracking-tight">
            No owners registered yet. <br />
            <span className="text-xs font-medium opacity-60 italic whitespace-nowrap">
              Invite landlords to begin managing their properties.
            </span>
          </p>
        </div>
      ) : (
        <div className="rounded-[2.5rem] border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 shadow-sm overflow-hidden border-separate">
          <div className="overflow-x-auto">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="bg-zinc-50/50 dark:bg-zinc-900/50 border-b border-zinc-100 dark:border-zinc-800">
                  <th className="text-left py-6 px-8 font-bold text-[10px] uppercase tracking-widest text-zinc-400">
                    Owner Identity
                  </th>
                  <th className="text-left py-6 px-8 font-bold text-[10px] uppercase tracking-widest text-zinc-400">
                    Status
                  </th>
                  <th className="text-left py-6 px-8 font-bold text-[10px] uppercase tracking-widest text-zinc-400">
                    Rent Payment Bank
                  </th>
                  <th className="text-right py-6 px-8 font-bold text-[10px] uppercase tracking-widest text-zinc-400">
                    Action
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-50 dark:divide-zinc-900">
                {owners.map((o) => (
                  <tr
                    key={o.id}
                    className="group hover:bg-zinc-50/30 dark:hover:bg-zinc-900/20 transition-colors"
                  >
                    <td className="py-6 px-8">
                      <div className="flex items-center gap-4">
                        <div className="w-10 h-10 rounded-2xl bg-zinc-100 dark:bg-zinc-900 flex items-center justify-center text-zinc-900 dark:text-zinc-100 font-bold border border-zinc-200 dark:border-zinc-800">
                          {o.name.charAt(0)}
                        </div>
                        <div className="flex flex-col">
                          <span className="font-bold text-zinc-900 dark:text-zinc-100">
                            {o.name}
                          </span>
                          <span className="text-xs text-zinc-500 flex items-center gap-1.5 mt-0.5">
                            <Mail className="w-3 h-3" /> {o.email}
                          </span>
                        </div>
                      </div>
                    </td>
                    <td className="py-6 px-8">
                      {o.status === "PENDING" || o.inviteAccepted === false ? (
                        <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[10px] font-black uppercase tracking-widest border bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/30 dark:text-amber-400 dark:border-amber-800/50">
                          <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
                          Invite Pending
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[10px] font-black uppercase tracking-widest border bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/30 dark:text-emerald-400 dark:border-emerald-800/50">
                          <CheckCircle2 className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                          Active
                        </span>
                      )}
                    </td>
                    <td className="py-6 px-8">
                      <div className="flex flex-col gap-1.5">
                        <span className="text-xs font-bold text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
                          <CreditCard className="w-3.5 h-3.5 text-zinc-400" />
                          {o.accountName || "—"}
                        </span>
                        <span className="text-[10px] font-bold text-zinc-500 tracking-wider">
                          {o.accountNumber
                            ? `${NIGERIAN_BANKS.find((b) => b.code === o.bankCode)?.name || "Bank"} • NUBAN: ${o.accountNumber}`
                            : "Account Pending"}
                        </span>
                        {o.pendingBankChange && (
                          <div className="mt-1 inline-flex flex-wrap items-center gap-2 px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50">
                            <span className="text-[10px] font-bold text-amber-800 dark:text-amber-300">
                              Pending Landlord Approval → {NIGERIAN_BANKS.find((b) => b.code === o.pendingBankChange?.proposedBankCode)?.name || o.pendingBankChange.proposedBankCode} · {o.pendingBankChange.proposedAccountNumber}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                cancelBankChangeMutation.mutate(
                                  o.pendingBankChange!.id,
                                )
                              }
                              disabled={cancelBankChangeMutation.isPending}
                              className="text-[10px] font-bold text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        )}
                      </div>
                    </td>
                    <td className="py-6 px-8 text-right">
                      <div className="flex items-center justify-end gap-2">
                        {o.status === "PENDING" || o.inviteAccepted === false ? (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => resendInviteMutation.mutate(o.id)}
                            disabled={resendingOwnerId === o.id || (cooldowns[o.id] || 0) > 0}
                            className="h-8 text-xs font-semibold gap-1.5 border-amber-200 hover:border-amber-400 hover:bg-amber-50/50 text-amber-800 dark:border-amber-900/50 dark:text-amber-300 dark:hover:bg-amber-950/20"
                            title="Resend invitation email with fresh credentials"
                          >
                            {resendingOwnerId === o.id ? (
                              <span className="w-3 h-3 border-2 border-amber-600 border-t-transparent rounded-full animate-spin" />
                            ) : (
                              <Send className="w-3 h-3" />
                            )}
                            {(cooldowns[o.id] || 0) > 0 ? `Wait ${cooldowns[o.id]}s` : "Resend Invite"}
                          </Button>
                        ) : (
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled
                            className="h-8 text-xs font-medium text-zinc-400 dark:text-zinc-600 cursor-not-allowed opacity-60 gap-1.5 hover:bg-transparent"
                            title="Landlord has already accepted the invitation"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                            Accepted
                          </Button>
                        )}
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setEditingOwner(o)}
                          className="h-8 text-xs font-semibold gap-1.5"
                          title={`Manage ${o.name} settings`}
                        >
                          <Settings2 className="w-3.5 h-3.5" />
                          Settings
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => setOwnerToDelete(o)}
                          className="hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/20 text-zinc-400"
                          title="Remove Owner"
                        >
                          <Trash2 className="w-4 h-4" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

function AddOwnerForm({
  workspaceId,
  onComplete,
}: {
  workspaceId: string;
  onComplete: () => void;
}) {
  const queryClient = useQueryClient();
  const [formData, setFormData] = React.useState({
    name: "",
    email: "",
    password: "",
    payoutStrategy: "MANAGER_COLLECTS",
    bankCode: "",
    accountNumber: "",
    accountName: "",
  });
  const [error, setError] = React.useState("");
  const [successEmail, setSuccessEmail] = React.useState("");

  const addOwnerMutation = useMutation({
    mutationFn: async () => {
      const res = await apiFetch(
        `${API_BASE_URL}/api/workspaces/${workspaceId}/owners`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(formData),
          credentials: "include",
        },
      );
      return res;
    },
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["owners", workspaceId] });
      toast.success(
        res?.message || "Landlord added and onboarding email sent securely.",
      );
      setSuccessEmail(formData.email);
    },
    onError: (e: Error) => {
      setError(e.message || "Failed to add owner");
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    addOwnerMutation.mutate();
  };
  const loading = addOwnerMutation.isPending;

  if (successEmail) {
    return (
      <div
        className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200"
        onClick={() => onComplete()}
      >
        <div
          className="relative max-w-lg w-full p-8 border border-emerald-200 dark:border-emerald-900/50 rounded-[2.5rem] bg-emerald-50 dark:bg-emerald-950 shadow-2xl text-center space-y-6 animate-in zoom-in-95 duration-300"
          onClick={(e) => e.stopPropagation()}
        >
          <CheckCircle2 className="w-12 h-12 text-emerald-500 mx-auto" />
          <div>
            <h4 className="text-xl font-bold text-emerald-900 dark:text-emerald-100">
              Landlord Added Successfully!
            </h4>
            <p className="text-sm text-emerald-700 dark:text-emerald-300 mt-2">
              Onboarding and sign-in instructions have been sent securely to{" "}
              <span className="font-bold">{successEmail}</span>.
            </p>
          </div>
          <Button type="button" variant="success" onClick={() => onComplete()}>
            Done
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200"
      onClick={() => onComplete()}
    >
      <div
        className="relative bg-white dark:bg-zinc-950 rounded-[2.5rem] shadow-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto animate-in zoom-in-95 duration-300"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between p-8 pb-0">
          <div>
            <h4 className="text-xl font-bold mb-1">Onboard New Landlord</h4>
            <p className="text-sm text-zinc-500">
              Configure owner details and payment agreements
            </p>
          </div>
          <Button
            type="button"
            variant="secondary"
            size="icon"
            className="self-start"
            onClick={() => onComplete()}
          >
            <X className="w-4 h-4" />
          </Button>
        </div>
        <form
          onSubmit={handleSubmit}
          className="p-8 space-y-10 relative overflow-hidden"
        >
          <div className="absolute top-0 right-0 w-64 h-64 bg-zinc-50 dark:bg-zinc-900/50 rounded-full blur-3xl -mr-32 -mt-32 opacity-50 pointer-events-none"></div>

          {error && (
            <div className="p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/30 text-rose-600 dark:text-rose-400 text-xs font-bold border border-rose-100 dark:border-rose-900/50 flex items-center gap-3">
              <AlertCircle className="w-4 h-4 flex-shrink-0" />
              {error}
            </div>
          )}

          <div className="grid gap-8 md:grid-cols-2 relative">
            <div className="space-y-2">
              <label className="text-[10px] font-black text-zinc-400 uppercase tracking-widest ml-1">
                Full Identity
              </label>
              <input
                required
                value={formData.name}
                onChange={(e) =>
                  setFormData({ ...formData, name: e.target.value })
                }
                className="w-full px-4 py-3.5 border border-zinc-200 dark:border-zinc-800 rounded-2xl bg-zinc-50/50 dark:bg-zinc-900/30 focus:outline-none focus:ring-2 focus:ring-zinc-900 dark:focus:ring-zinc-200 transition-all font-bold placeholder:font-normal"
                placeholder="e.g. Johnathan Doe"
              />
            </div>
            <div className="space-y-2">
              <label className="text-[10px] font-black text-zinc-400 uppercase tracking-widest ml-1">
                Communication Email
              </label>
              <input
                type="email"
                required
                value={formData.email}
                onChange={(e) =>
                  setFormData({ ...formData, email: e.target.value })
                }
                className="w-full px-4 py-3.5 border border-zinc-200 dark:border-zinc-800 rounded-2xl bg-zinc-50/50 dark:bg-zinc-900/30 focus:outline-none focus:ring-2 focus:ring-zinc-900 dark:focus:ring-zinc-200 transition-all font-bold placeholder:font-normal"
                placeholder="landlord@example.com"
              />
            </div>
            <div className="md:col-span-2 space-y-2">
              <label className="text-[10px] font-black text-zinc-400 uppercase tracking-widest ml-1">
                Access Authentication (Temporary Password)
              </label>
              <input
                value={formData.password}
                onChange={(e) =>
                  setFormData({ ...formData, password: e.target.value })
                }
                className="w-full px-4 py-3.5 border border-zinc-200 dark:border-zinc-800 rounded-2xl bg-zinc-50/50 dark:bg-zinc-900/30 focus:outline-none focus:ring-2 focus:ring-zinc-900 dark:focus:ring-zinc-200 transition-all font-bold placeholder:font-normal"
                placeholder="Leave blank to auto-generate & email securely"
              />
            </div>

            <div className="md:col-span-2 space-y-8 pt-6">
              <div className="flex items-center gap-3">
                <div className="h-[1px] flex-1 bg-zinc-100 dark:border-zinc-800" />
                <span className="text-[10px] font-black text-zinc-300 uppercase tracking-[0.3em]">
                  Rent Payment Bank Account
                </span>
                <div className="h-[1px] flex-1 bg-zinc-100 dark:border-zinc-800" />
              </div>

              <div className="grid gap-8 md:grid-cols-2">
                <div className="space-y-2">
                  <label className="text-[10px] font-black text-zinc-400 uppercase tracking-widest ml-1">
                    Receiving Financial Institution
                  </label>
                  <select
                    required
                    value={formData.bankCode}
                    onChange={(e) =>
                      setFormData({ ...formData, bankCode: e.target.value })
                    }
                    className="w-full px-4 py-3.5 border border-zinc-200 dark:border-zinc-800 rounded-2xl bg-zinc-50/50 dark:bg-zinc-900/30 focus:outline-none focus:ring-2 focus:ring-zinc-900 dark:focus:ring-zinc-200 transition-all font-bold appearance-none cursor-pointer"
                  >
                    <option value="">Select bank...</option>
                    {NIGERIAN_BANKS.sort((a, b) =>
                      a.name.localeCompare(b.name),
                    ).map((b) => (
                      <option key={b.code} value={b.code}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-2">
                  <label className="text-[10px] font-black text-zinc-400 uppercase tracking-widest ml-1">
                    NUBAN Account Number
                  </label>
                  <input
                    required
                    maxLength={10}
                    value={formData.accountNumber}
                    onChange={(e) =>
                      setFormData({
                        ...formData,
                        accountNumber: e.target.value.replace(/[^0-9]/g, ""),
                      })
                    }
                    className="w-full px-4 py-3.5 border border-zinc-200 dark:border-zinc-800 rounded-2xl bg-zinc-50/50 dark:bg-zinc-900/30 focus:outline-none focus:ring-2 focus:ring-zinc-900 dark:focus:ring-zinc-200 font-black tracking-[0.2em]"
                    placeholder="0000000000"
                  />
                </div>
                <div className="md:col-span-2 space-y-2">
                  <label className="text-[10px] font-black text-zinc-400 uppercase tracking-widest ml-1">
                    Account Holder Name (Legal)
                  </label>
                  <input
                    required
                    value={formData.accountName}
                    onChange={(e) =>
                      setFormData({ ...formData, accountName: e.target.value })
                    }
                    className="w-full px-4 py-3.5 border border-zinc-200 dark:border-zinc-800 rounded-2xl bg-zinc-50/50 dark:bg-zinc-900/30 focus:outline-none focus:ring-2 focus:ring-zinc-900 dark:focus:ring-zinc-200 font-bold placeholder:font-normal"
                    placeholder="AS SEEN ON BANK RECORDS"
                  />
                </div>
              </div>
              <div className="p-4 rounded-2xl bg-zinc-50 dark:bg-zinc-900/50 border border-zinc-100 dark:border-zinc-800 flex items-start gap-3">
                <Banknote className="w-4 h-4 text-zinc-400 mt-0.5" />
                <p className="text-[11px] font-medium text-zinc-500 leading-relaxed">
                  Tenants assigned to this landlord&apos;s properties will pay rent into this account. Initial setup applies immediately; future changes require the landlord&apos;s approval.
                </p>
              </div>
            </div>
          </div>
          <div className="flex justify-end pt-4 gap-4">
            <Button onClick={() => onComplete()} type="button" variant="ghost">
              Cancel
            </Button>
            <Button
              disabled={
                loading ||
                !formData.name ||
                !formData.email ||
                !formData.bankCode ||
                formData.accountNumber.length !== 10 ||
                !formData.accountName
              }
              type="submit"
              isLoading={loading}
              size="lg"
              className="uppercase tracking-widest font-black"
            >
              {loading ? "Processing..." : "Authorize Add"}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface ConfirmDeleteModalProps {
  ownerName: string;
  onConfirm: () => void;
  onCancel: () => void;
  isPending: boolean;
}

function ConfirmDeleteModal({
  ownerName,
  onConfirm,
  onCancel,
  isPending,
}: ConfirmDeleteModalProps) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200"
      onClick={onCancel}
    >
      <div
        className="relative bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-[2rem] shadow-2xl max-w-md w-full p-8 space-y-6 text-center animate-in zoom-in-95 duration-300"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="w-16 h-16 rounded-full bg-rose-50 dark:bg-rose-950/30 border border-rose-100 dark:border-rose-900/50 flex items-center justify-center mx-auto animate-bounce duration-1000">
          <Trash2 className="w-8 h-8 text-rose-600 dark:text-rose-400" />
        </div>

        <div className="space-y-2">
          <h4 className="text-xl font-black text-zinc-900 dark:text-zinc-50 tracking-tight">
            Remove Landlord
          </h4>
          <p className="text-sm text-zinc-500 leading-relaxed font-medium">
            Are you sure you want to remove{" "}
            <span className="font-bold text-zinc-900 dark:text-zinc-100">
              {ownerName}
            </span>
            ?
          </p>
          <div className="p-3.5 rounded-xl bg-amber-50/50 dark:bg-amber-950/20 border border-amber-100/50 dark:border-amber-900/30 text-amber-600 dark:text-amber-400 text-xs font-bold text-left flex items-start gap-2.5 mt-2">
            <AlertCircle className="w-4.5 h-4.5 mt-0.5 shrink-0" />
            <span>
              This action is permanent. All associated properties will become
              unassigned.
            </span>
          </div>
        </div>

        <div className="flex justify-end gap-3 pt-2">
          <Button
            onClick={onCancel}
            type="button"
            variant="ghost"
            className="w-full"
            disabled={isPending}
          >
            Cancel
          </Button>
          <Button
            onClick={onConfirm}
            type="button"
            variant="danger"
            className="w-full font-black uppercase tracking-wider"
            isLoading={isPending}
          >
            Confirm
          </Button>
        </div>
      </div>
    </div>
  );
}

/* ============================================================
   EDIT LANDLORD PROFILE & SETTLEMENT MODAL
   ============================================================ */
interface EditOwnerModalProps {
  owner: Owner;
  workspaceId: string;
  onClose: () => void;
  onSuccess: () => void;
}

function EditOwnerModal({
  owner,
  workspaceId,
  onClose,
  onSuccess,
}: EditOwnerModalProps) {
  const hasExistingBank = Boolean(
    owner.accountNumber && owner.accountNumber.trim().length > 0,
  );
  const [name, setName] = React.useState(owner.name || "");
  const [address, setAddress] = React.useState(owner.address || "");
  const [occupation, setOccupation] = React.useState(owner.occupation || "");
  const [bankCode, setBankCode] = React.useState(
    normalizeBankCode(owner.bankCode),
  );
  const [accountNumber, setAccountNumber] = React.useState(
    owner.accountNumber || "",
  );
  const [accountName, setAccountName] = React.useState(owner.accountName || "");
  const [reason, setReason] = React.useState("");
  const [isSaving, setIsSaving] = React.useState(false);
  const [isCancelling, setIsCancelling] = React.useState(false);
  const [localPendingChange, setLocalPendingChange] = React.useState(
    owner.pendingBankChange || null,
  );
  const queryClient = useQueryClient();

  const handleCancelPending = async () => {
    if (!localPendingChange) return;
    setIsCancelling(true);
    try {
      await apiFetch(
        `${API_BASE_URL}/api/workspaces/${workspaceId}/bank-change-requests/${localPendingChange.id}/cancel`,
        {
          method: "POST",
          credentials: "include",
        },
      );
      setLocalPendingChange(null);
      queryClient.invalidateQueries({ queryKey: ["owners", workspaceId] });
      toast.success("Pending bank account change request cancelled.");
    } catch (err: unknown) {
      toast.error(
        err instanceof Error ? err.message : "Failed to cancel change request",
      );
    } finally {
      setIsCancelling(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);

    try {
      const res = await apiFetch(
        `${API_BASE_URL}/api/workspaces/${workspaceId}/owners/${owner.id}`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: name.trim() || undefined,
            address: address.trim() || null,
            occupation: occupation.trim() || null,
            payoutStrategy: "MANAGER_COLLECTS",
            bankCode: bankCode || null,
            accountNumber: accountNumber || null,
            accountName: accountName || null,
            reason: reason.trim() || null,
          }),
          credentials: "include",
        },
      );
      if (res?.requiresApproval) {
        toast.info(
          res.message ||
            "Bank change request sent to this landlord for approval. Current account remains active until approved.",
        );
      } else {
        toast.success(
          res?.message || "Landlord settings updated successfully!",
        );
      }
      onSuccess();
    } catch (err: unknown) {
      toast.error(
        err instanceof Error
          ? err.message
          : "Failed to update landlord settings",
      );
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#060B19]/65 backdrop-blur-sm animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        className="relative bg-white dark:bg-[#0D1829] border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl max-w-xl w-full overflow-hidden flex flex-col max-h-[90vh] animate-in zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex justify-between items-center bg-slate-50/80 dark:bg-[#081021]">
          <div>
            <h3 className="text-base font-bold text-[#0A192F] dark:text-slate-50">
              Landlord Settings — {owner.name}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Changes here apply strictly to {owner.name} and their assigned
              properties.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 hover:bg-slate-200/60 dark:hover:bg-[#13223D] rounded-lg text-slate-400 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form
          onSubmit={handleSave}
          className="flex-1 overflow-y-auto p-6 space-y-6"
        >
          {/* Section 1: Profile Details */}
          <div className="space-y-3">
            <h4 className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
              Profile &amp; Contact Details
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Full Name
                </label>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full px-3.5 py-2.5 border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50/60 dark:bg-[#081021] text-sm font-semibold text-[#0A192F] dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#0066FF]"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Email Address
                </label>
                <input
                  disabled
                  value={owner.email}
                  className="w-full px-3.5 py-2.5 border border-slate-200 dark:border-slate-800 rounded-lg bg-slate-100 dark:bg-[#060B19] text-sm font-medium text-slate-500 dark:text-slate-400 cursor-not-allowed"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                  House Address
                </label>
                <input
                  placeholder="Optional residential/office address"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className="w-full px-3.5 py-2.5 border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50/60 dark:bg-[#081021] text-sm font-medium text-[#0A192F] dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#0066FF]"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Occupation
                </label>
                <input
                  placeholder="Optional occupation"
                  value={occupation}
                  onChange={(e) => setOccupation(e.target.value)}
                  className="w-full px-3.5 py-2.5 border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50/60 dark:bg-[#081021] text-sm font-medium text-[#0A192F] dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#0066FF]"
                />
              </div>
            </div>
          </div>

          {/* Section 2: Rent Payment Bank Account */}
          <div className="space-y-3 pt-4 border-t border-slate-200 dark:border-slate-800">
            <h4 className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
              Rent Payment Bank Account ({owner.name})
            </h4>

            {hasExistingBank && (
              <div className="p-3 rounded-lg bg-[#EFF6FF]/80 dark:bg-[#0066FF]/10 border border-[#BFDBFE] dark:border-[#3B82F6]/30 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <span className="font-semibold text-[#0052CC] dark:text-[#60A5FA] block">
                    Current Active Account (Shown to Tenants)
                  </span>
                  <span className="font-mono font-bold text-[#0A192F] dark:text-slate-100">
                    {owner.accountNumber}
                  </span>{" "}
                  <span className="text-slate-600 dark:text-slate-300">
                    · {resolveBankName(owner.bankCode)} ·{" "}
                    {owner.accountName || "—"}
                  </span>
                </div>
              </div>
            )}

            {localPendingChange && (
              <div className="p-3.5 rounded-lg bg-amber-50/90 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800/60 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                <div>
                  <span className="font-bold text-amber-800 dark:text-amber-300 block">
                    Pending Approval from {owner.name}
                  </span>
                  <span className="text-slate-700 dark:text-slate-200">
                    Proposed:{" "}
                    <strong className="font-mono">
                      {localPendingChange.proposedAccountNumber}
                    </strong>{" "}
                    · {resolveBankName(localPendingChange.proposedBankCode)} (
                    {localPendingChange.proposedAccountName})
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleCancelPending}
                  disabled={isCancelling}
                  className="px-2.5 py-1 rounded-md border border-rose-200 dark:border-rose-800 bg-white dark:bg-[#0D1829] text-rose-600 dark:text-rose-400 font-semibold hover:bg-rose-50 transition-colors shrink-0 cursor-pointer"
                >
                  {isCancelling ? "Cancelling..." : "Cancel Request"}
                </button>
              </div>
            )}

            {hasExistingBank && (
              <div className="p-3 rounded-lg bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200/80 dark:border-amber-800/50 text-[11px] font-medium text-amber-800 dark:text-amber-300 leading-relaxed">
                Changing {owner.name}&apos;s existing bank account sends an
                approval request strictly to {owner.name}. The current account
                stays active until {owner.name} approves.
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Settlement Bank
                </label>
                <select
                  value={bankCode}
                  onChange={(e) => setBankCode(e.target.value)}
                  className="w-full px-3.5 py-2.5 border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50/60 dark:bg-[#081021] text-sm font-semibold text-[#0A192F] dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#0066FF] cursor-pointer"
                >
                  <option value="">Select Settlement Bank</option>
                  {NIGERIAN_BANKS.map((bank) => (
                    <option key={bank.code} value={bank.code}>
                      {bank.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Account Number (NUBAN)
                </label>
                <input
                  maxLength={10}
                  placeholder="10-digit Account Number"
                  value={accountNumber}
                  onChange={(e) => {
                    const cleaned = e.target.value.replace(/\D/g, "");
                    setAccountNumber(cleaned);
                  }}
                  className="w-full px-3.5 py-2.5 border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50/60 dark:bg-[#081021] font-mono text-sm font-semibold text-[#0A192F] dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#0066FF]"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                Account Name
              </label>
              <input
                placeholder="Beneficiary Account Name"
                value={accountName}
                onChange={(e) => setAccountName(e.target.value)}
                className="w-full px-3.5 py-2.5 border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50/60 dark:bg-[#081021] text-sm font-semibold text-[#0A192F] dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#0066FF]"
              />
            </div>

            {hasExistingBank && (
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Reason for Change (Optional — sent to {owner.name})
                </label>
                <textarea
                  rows={2}
                  placeholder="e.g. Switching collection account as discussed"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  className="w-full px-3.5 py-2.5 border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50/60 dark:bg-[#081021] text-sm font-medium text-[#0A192F] dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#0066FF] resize-none"
                />
              </div>
            )}
          </div>

          {/* Section 3: Assigned Properties */}
          <div className="space-y-2.5 pt-4 border-t border-slate-200 dark:border-slate-800">
            <h4 className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
              Assigned Properties ({owner.assignedProperties?.length ?? 0})
            </h4>
            {owner.assignedProperties && owner.assignedProperties.length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {owner.assignedProperties.map((prop) => (
                  <div
                    key={prop.id}
                    className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-[#081021] text-xs"
                  >
                    <p className="font-semibold text-[#0A192F] dark:text-slate-100 truncate">
                      {prop.name}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {prop.unitInfo || prop.address || "Assigned"}
                    </p>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                No properties assigned to this landlord yet.
              </p>
            )}
          </div>

          {/* Section 4: Recent Bank Change History */}
          {owner.bankChangeHistory && owner.bankChangeHistory.length > 0 && (
            <div className="space-y-2.5 pt-4 border-t border-slate-200 dark:border-slate-800">
              <h4 className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                Bank Change History
              </h4>
              <div className="space-y-2">
                {owner.bankChangeHistory.slice(0, 5).map((item) => {
                  const statusClass =
                    item.status === "APPROVED"
                      ? "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-400 dark:border-emerald-800/60"
                      : item.status === "REJECTED"
                        ? "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-400 dark:border-rose-800/60"
                        : item.status === "PENDING"
                          ? "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/60"
                          : "bg-slate-100 text-slate-600 border-slate-200 dark:bg-[#13223D] dark:text-slate-400 dark:border-slate-700";

                  return (
                    <div
                      key={item.id}
                      className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#081021] flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-medium text-[#0A192F] dark:text-slate-100 truncate">
                          {resolveBankName(item.proposedBankCode)} ·{" "}
                          <span className="font-mono">
                            {item.proposedAccountNumber}
                          </span>{" "}
                          ({item.proposedAccountName})
                        </p>
                        {item.rejectionReason && (
                          <p className="text-[11px] text-rose-600 dark:text-rose-400 truncate mt-0.5">
                            Reason: {item.rejectionReason}
                          </p>
                        )}
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded border text-[10px] font-bold uppercase shrink-0 ${statusClass}`}
                      >
                        {item.status}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="pt-4 flex justify-end gap-3 border-t border-slate-200 dark:border-slate-800">
            <Button type="button" variant="outline" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant="accent"
              size="sm"
              isLoading={isSaving}
              disabled={isSaving}
            >
              {isSaving
                ? "Submitting..."
                : hasExistingBank &&
                    (bankCode !== normalizeBankCode(owner.bankCode) ||
                      accountNumber !== (owner.accountNumber || "") ||
                      accountName !== (owner.accountName || ""))
                  ? "Request Bank Change"
                  : "Save Landlord Settings"}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
