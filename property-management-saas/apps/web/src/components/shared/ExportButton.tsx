"use client";

import * as React from "react";
import {
  ChevronDown,
  Download,
  FileDown,
  FileSpreadsheet,
  Loader2,
  Lock,
} from "lucide-react";
import { API_BASE_URL } from "@/lib/api";
import { supabase } from "@/lib/supabase";
import { Button } from "./Button";

interface ExportButtonProps {
  workspaceId: string;
  type: "tenants" | "payments" | "properties";
  plan?: string;
  canManageBilling?: boolean;
}

export function ExportButton({
  workspaceId,
  type,
  plan,
  canManageBilling = true,
}: ExportButtonProps) {
  const [loading, setLoading] = React.useState<"csv" | "pdf" | null>(null);
  const [isOpen, setIsOpen] = React.useState(false);
  const containerRef = React.useRef<HTMLDivElement>(null);
  const isEnterprise = plan === "ENTERPRISE";

  React.useEffect(() => {
    if (!isOpen) return;

    const handleClickOutside = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setIsOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsOpen(false);
      }
    };

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen]);

  const handleExport = async (format: "csv" | "pdf") => {
    if (!isEnterprise || !workspaceId) return;
    setLoading(format);
    try {
      const { data } = await supabase.auth.getSession();
      const token = data?.session?.access_token;

      const response = await fetch(
        `${API_BASE_URL}/api/workspaces/${workspaceId}/export/${type}?format=${format}`,
        {
          headers: {
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          credentials: "include",
        },
      );

      if (!response.ok) {
        const err = await response.json();
        throw new Error(err.error || "Export failed");
      }

      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${type}-${new Date().toISOString().split("T")[0]}.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
      setIsOpen(false);
    } catch (err: unknown) {
      const errorObj = err as Error;
      console.error("Export error:", errorObj);
      alert(errorObj.message || "Failed to export data");
    } finally {
      setLoading(null);
    }
  };

  return (
    <div
      ref={containerRef}
      className="relative"
      aria-label="Export Form"
    >
      <Button
        type="button"
        variant="outline"
        size="md"
        onClick={() => setIsOpen((prev) => !prev)}
        disabled={!!loading}
        aria-expanded={isOpen}
        aria-haspopup="menu"
      >
        {loading ? (
          <Loader2 className="w-4 h-4 animate-spin text-slate-500" />
        ) : (
          <Download className="w-4 h-4 text-slate-500 dark:text-slate-400" />
        )}
        <span>{loading ? `Exporting ${loading.toUpperCase()}...` : "Export"}</span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-slate-400 transition-transform duration-150 ${
            isOpen ? "rotate-180" : ""
          }`}
        />
      </Button>

      {isOpen && (
        <div
          role="menu"
          className="absolute right-0 mt-1.5 min-w-[220px] rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1829] shadow-lg p-1 z-30"
        >
          <div className="flex items-center justify-between px-2.5 py-1.5 border-b border-slate-100 dark:border-slate-800/80 mb-1">
            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Download ledger
            </span>
            {!isEnterprise && (
              <span className="inline-flex items-center gap-1 text-[10px] font-mono font-medium uppercase tracking-wide px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#13223D] text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                <Lock className="w-2.5 h-2.5" />
                Enterprise
              </span>
            )}
          </div>

          <button
            type="button"
            role="menuitem"
            onClick={() => handleExport("csv")}
            disabled={!isEnterprise || !!loading}
            title={
              isEnterprise
                ? `Download ${type} as CSV`
                : canManageBilling
                  ? "Upgrade to Enterprise to export data"
                  : "Available on Enterprise workspaces — contact your property manager"
            }
            className="w-full flex items-center justify-between gap-3 px-2.5 py-2 rounded-md text-left hover:bg-slate-100/80 dark:hover:bg-[#13223D] disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
          >
            <span className="flex items-center gap-2.5">
              {loading === "csv" ? (
                <Loader2 className="w-4 h-4 animate-spin text-emerald-700 dark:text-emerald-400 shrink-0" />
              ) : (
                <FileSpreadsheet className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
              )}
              <span>
                <span className="block text-xs font-medium text-[#0A192F] dark:text-slate-100">
                  Export CSV
                </span>
                <span className="block text-[11px] font-mono text-slate-500 dark:text-slate-400">
                  .csv ledger
                </span>
              </span>
            </span>
            {!isEnterprise && <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" />}
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => handleExport("pdf")}
            disabled={!isEnterprise || !!loading}
            title={
              isEnterprise
                ? `Download ${type} as PDF Report`
                : canManageBilling
                  ? "Upgrade to Enterprise for PDF Reports"
                  : "Available on Enterprise workspaces — contact your property manager"
            }
            className="w-full flex items-center justify-between gap-3 px-2.5 py-2 rounded-md text-left hover:bg-slate-100/80 dark:hover:bg-[#13223D] disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
          >
            <span className="flex items-center gap-2.5">
              {loading === "pdf" ? (
                <Loader2 className="w-4 h-4 animate-spin text-[#0066FF] dark:text-[#60A5FA] shrink-0" />
              ) : (
                <FileDown className="w-4 h-4 text-[#0066FF] dark:text-[#60A5FA] shrink-0" />
              )}
              <span>
                <span className="block text-xs font-medium text-[#0A192F] dark:text-slate-100">
                  Download PDF
                </span>
                <span className="block text-[11px] font-mono text-slate-500 dark:text-slate-400">
                  .pdf statement
                </span>
              </span>
            </span>
            {!isEnterprise && <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" />}
          </button>

          {!isEnterprise && (
            <p className="px-2.5 pt-1.5 pb-1 mt-1 border-t border-slate-100 dark:border-slate-800/80 text-[11px] text-slate-500 dark:text-slate-400">
              {canManageBilling
                ? "Requires Enterprise plan"
                : "Available on Enterprise workspaces — contact your property manager"}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
