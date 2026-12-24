"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { format, formatDistanceToNow } from "date-fns";
import {
  Activity,
  AlertOctagon,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Code2,
  Copy,
  Globe,
  Info,
  RefreshCw,
  Search,
  Server,
  Smartphone,
  Terminal,
  Trash2,
  User,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import { apiFetch, API_BASE_URL } from "@/lib/api";

function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

export interface ErrorLogUser {
  id: string;
  email: string | null;
  name: string | null;
  role: string | null;
}

export interface SystemErrorLogItem {
  id: string;
  level: "error" | "warn" | "info" | string;
  message: string;
  stack: string | null;
  source: string;
  url: string | null;
  method: string | null;
  statusCode: number | null;
  requestId: string | null;
  user: ErrorLogUser | null;
  context: Record<string, unknown> | null;
  createdAt: string;
}

interface ErrorsApiResponse {
  errors: SystemErrorLogItem[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  summary?: {
    totalMatching: number;
    serverErrors24h: number;
    affectedUsers24h: number;
  };
}

interface HealthReadyResponse {
  status: "ok" | "degraded";
  checks?: {
    api: string;
    database: string;
  };
  latencyMs?: number;
  timestamp?: string;
}

type SourceFilter = "" | "server" | "api" | "web-server" | "web" | "mobile";
type LevelFilter = "" | "error" | "warn" | "info";

const SOURCE_OPTIONS: ReadonlyArray<{ id: SourceFilter; label: string }> = [
  { id: "server", label: "Server Errors (API + SSR)" },
  { id: "", label: "All Sources" },
  { id: "api", label: "API Server" },
  { id: "web-server", label: "Next.js Server" },
  { id: "web", label: "Web Client" },
  { id: "mobile", label: "Mobile App" },
];

function extractFirstAppStackFrame(stack: string | null): string | null {
  if (!stack) return null;
  const lines = stack
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("at "));
  if (lines.length === 0) return null;
  const appFrame = lines.find(
    (line) => !line.includes("node_modules") && !line.includes("node:internal"),
  );
  return appFrame || lines[0] || null;
}

function buildDiagnosticReport(item: SystemErrorLogItem): string {
  const methodAndUrl = `${item.method ? `${item.method} ` : ""}${item.url || "(no URL recorded)"}`;
  const userLine = item.user
    ? `${item.user.name || "Unnamed"} <${item.user.email || "no-email"}> [${item.user.role || "USER"}] (id: ${item.user.id})`
    : `Unauthenticated / Anonymous${typeof item.context?.ip === "string" ? ` (IP: ${item.context.ip})` : ""}`;

  const sections = [
    `# PropertyStack Error Diagnostic (${item.id})`,
    `- Timestamp: ${new Date(item.createdAt).toISOString()}`,
    `- Severity / Source: ${item.level.toUpperCase()} · ${item.source}`,
    `- Status / Request ID: ${item.statusCode ?? "N/A"} · ${item.requestId || "N/A"}`,
    `- URL: ${methodAndUrl}`,
    `- User: ${userLine}`,
    ``,
    `## Error Message`,
    item.message,
    ``,
    `## Stack Trace`,
    item.stack || "(No stack trace captured)",
  ];

  if (item.context && Object.keys(item.context).length > 0) {
    sections.push(``, `## Sanitized Request Context`, JSON.stringify(item.context, null, 2));
  }

  return sections.join("\n");
}

function getSourceMeta(source: string): {
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  badgeClass: string;
} {
  const normalized = source.toLowerCase();
  if (normalized === "api") {
    return {
      label: "API Server",
      icon: Server,
      badgeClass:
        "bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/25",
    };
  }
  if (normalized === "web-server") {
    return {
      label: "Next.js Server",
      icon: Terminal,
      badgeClass:
        "bg-amber-500/10 text-amber-800 dark:text-amber-300 border-amber-500/25",
    };
  }
  if (normalized === "mobile") {
    return {
      label: "Mobile Client",
      icon: Smartphone,
      badgeClass:
        "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25",
    };
  }
  if (normalized === "web") {
    return {
      label: "Web Client",
      icon: Globe,
      badgeClass:
        "bg-[#0066FF]/10 text-[#0066FF] dark:text-blue-300 border-[#0066FF]/25",
    };
  }
  return {
    label: source,
    icon: Terminal,
    badgeClass:
      "bg-zinc-500/10 text-zinc-700 dark:text-zinc-300 border-zinc-500/25",
  };
}

function getMethodBadgeClass(method: string | null): string {
  const upper = (method || "").toUpperCase();
  if (upper === "GET") {
    return "bg-[#0066FF]/10 text-[#0066FF] dark:text-blue-300 border-[#0066FF]/25";
  }
  if (upper === "POST") {
    return "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25";
  }
  if (upper === "PUT" || upper === "PATCH") {
    return "bg-amber-500/10 text-amber-800 dark:text-amber-300 border-amber-500/25";
  }
  if (upper === "DELETE") {
    return "bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/25";
  }
  return "bg-zinc-500/10 text-zinc-700 dark:text-zinc-300 border-zinc-500/25";
}

export function SystemErrorLogs(): React.JSX.Element {
  const queryClient = useQueryClient();
  const [page, setPage] = React.useState<number>(1);
  const [source, setSource] = React.useState<SourceFilter>("server");
  const [level, setLevel] = React.useState<LevelFilter>("");
  const [searchInput, setSearchInput] = React.useState<string>("");
  const [debouncedSearch, setDebouncedSearch] = React.useState<string>("");
  const [expandedIds, setExpandedIds] = React.useState<Record<string, boolean>>(
    {},
  );
  const [contextOpenIds, setContextOpenIds] = React.useState<
    Record<string, boolean>
  >({});
  const [copiedKey, setCopiedKey] = React.useState<string | null>(null);

  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 260);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const {
    data,
    isLoading,
    isFetching,
    refetch,
  } = useQuery<ErrorsApiResponse>({
    queryKey: ["super-admin-errors", page, level, source, debouncedSearch],
    queryFn: async () => {
      const params = new URLSearchParams();
      params.set("page", String(page));
      params.set("limit", "25");
      if (level) params.set("level", level);
      if (source) params.set("source", source);
      if (debouncedSearch) params.set("search", debouncedSearch);
      return (await apiFetch(
        `${API_BASE_URL}/api/super-admin/errors?${params.toString()}`,
      )) as ErrorsApiResponse;
    },
  });

  const { data: healthData, refetch: refetchHealth } =
    useQuery<HealthReadyResponse>({
      queryKey: ["super-admin-health-ready"],
      queryFn: async () => {
        const res = await fetch(`${API_BASE_URL}/health/ready`, {
          cache: "no-store",
        });
        const json = (await res.json()) as HealthReadyResponse;
        return json;
      },
      refetchInterval: 30_000,
      retry: false,
    });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      return apiFetch(`${API_BASE_URL}/api/super-admin/errors/${id}`, {
        method: "DELETE",
      });
    },
    onSuccess: () => {
      toast.success("Error log entry dismissed");
      void queryClient.invalidateQueries({ queryKey: ["super-admin-errors"] });
      void queryClient.invalidateQueries({ queryKey: ["super-admin-stats"] });
    },
  });

  const copyToClipboard = async (
    text: string,
    key: string,
    label: string,
  ): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      toast.success(`${label} copied to clipboard`);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 1800);
    } catch {
      toast.error("Clipboard access unavailable");
    }
  };

  const toggleExpand = (id: string): void => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const toggleContext = (id: string): void => {
    setContextOpenIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const errors: SystemErrorLogItem[] = data?.errors ?? [];
  const total = data?.total ?? 0;
  const totalPages = Math.max(1, data?.totalPages ?? 1);
  const serverErrors24h = data?.summary?.serverErrors24h ?? 0;
  const affectedUsers24h = data?.summary?.affectedUsers24h ?? 0;
  const isDbHealthy = healthData?.status === "ok";

  return (
    <section
      aria-label="Server Error Flight Recorder"
      className="space-y-6"
    >
      {/* Asymmetric 78/22 Diagnostic Telemetry Strip */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        <div className="lg:col-span-9 bg-card border border-border rounded-none sm:rounded-sm p-5 border-l-4 border-l-rose-600 flex flex-col justify-between gap-4 shadow-xs">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 text-[10px] font-mono font-extrabold uppercase tracking-widest bg-rose-500/10 text-rose-700 dark:text-rose-400 border border-rose-500/25">
                  <AlertOctagon className="w-3 h-3" />
                  Flight Recorder
                </span>
                <span className="text-[11px] font-mono text-muted-foreground">
                  90-day retention · automatic secret redaction
                </span>
              </div>
              <h3 className="text-lg font-extrabold tracking-tight text-foreground mt-1.5">
                Server Exceptions, Attributed Users &amp; Stack Traces
              </h3>
            </div>

            <button
              type="button"
              onClick={() => {
                void refetch();
                void refetchHealth();
              }}
              disabled={isFetching}
              className="inline-flex items-center gap-2 min-h-10 px-3.5 bg-background hover:bg-muted border border-border text-xs font-bold text-foreground transition-colors motion-reduce:transition-none cursor-pointer disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <RefreshCw
                className={cn(
                  "w-3.5 h-3.5 text-muted-foreground",
                  isFetching && "animate-spin",
                )}
              />
              Refresh Feed
            </button>
          </div>

          <div className="grid grid-cols-3 gap-4 pt-3 border-t border-border/70">
            <div>
              <span className="block text-[10px] font-mono font-bold uppercase tracking-wider text-muted-foreground">
                Matching Logs
              </span>
              <span className="text-2xl font-black font-mono text-foreground tracking-tight">
                {total.toLocaleString()}
              </span>
            </div>
            <div className="border-l border-border/70 pl-4">
              <span className="block text-[10px] font-mono font-bold uppercase tracking-wider text-muted-foreground">
                Server 5xx (24h)
              </span>
              <span
                className={cn(
                  "text-2xl font-black font-mono tracking-tight",
                  serverErrors24h > 0
                    ? "text-rose-600 dark:text-rose-400"
                    : "text-emerald-600 dark:text-emerald-400",
                )}
              >
                {serverErrors24h.toLocaleString()}
              </span>
            </div>
            <div className="border-l border-border/70 pl-4">
              <span className="block text-[10px] font-mono font-bold uppercase tracking-wider text-muted-foreground">
                Affected Users (24h)
              </span>
              <span className="text-2xl font-black font-mono text-foreground tracking-tight">
                {affectedUsers24h.toLocaleString()}
              </span>
            </div>
          </div>
        </div>

        {/* Live Readiness & Uptime Probe Card */}
        <div className="lg:col-span-3 bg-zinc-950 text-zinc-100 border border-zinc-800 rounded-none sm:rounded-sm p-5 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-mono font-bold uppercase tracking-widest text-zinc-400">
              Readiness Probe
            </span>
            <span
              className={cn(
                "inline-flex items-center gap-1.5 px-2 py-0.5 text-[10px] font-mono font-bold uppercase border",
                isDbHealthy
                  ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/30"
                  : "bg-rose-500/15 text-rose-400 border-rose-500/30",
              )}
            >
              <span
                className={cn(
                  "w-1.5 h-1.5 rounded-full",
                  isDbHealthy ? "bg-emerald-400 animate-pulse" : "bg-rose-400",
                )}
              />
              {healthData ? (isDbHealthy ? "HEALTHY" : "DEGRADED") : "PROBING"}
            </span>
          </div>

          <div>
            <div className="text-xs font-mono text-zinc-400">
              GET /health/ready
            </div>
            <div className="text-xl font-black font-mono text-white mt-0.5">
              {typeof healthData?.latencyMs === "number"
                ? `${healthData.latencyMs} ms`
                : isDbHealthy
                  ? "200 OK"
                  : "—"}
            </div>
          </div>

          <div className="text-[11px] font-mono text-zinc-400 flex items-center justify-between pt-2 border-t border-zinc-800">
            <span>API: {healthData?.checks?.api?.toUpperCase() || "UP"}</span>
            <span>
              DB: {healthData?.checks?.database?.toUpperCase() || "CHECKING"}
            </span>
          </div>
        </div>
      </div>

      {/* Scope Pills + Search + Severity Controls */}
      <div className="bg-card border border-border rounded-none sm:rounded-sm p-4 space-y-3.5 shadow-xs">
        <div
          role="tablist"
          aria-label="Error source scope"
          className="flex flex-wrap items-center gap-1.5"
        >
          {SOURCE_OPTIONS.map((opt) => {
            const isActive = source === opt.id;
            return (
              <button
                key={opt.id || "all"}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => {
                  setSource(opt.id);
                  setPage(1);
                }}
                className={cn(
                  "min-h-9 px-3 py-1.5 text-xs font-bold border transition-colors motion-reduce:transition-none cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  isActive
                    ? "bg-zinc-900 text-white border-zinc-900 dark:bg-zinc-100 dark:text-zinc-950 dark:border-zinc-100"
                    : "bg-background text-muted-foreground border-border hover:text-foreground hover:bg-muted/60",
                )}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
          <div className="relative flex-1">
            <Search
              aria-hidden="true"
              className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground"
            />
            <input
              id="error-log-search"
              type="search"
              aria-label="Search errors by URL, user email, message, or stack trace"
              placeholder="Filter by request URL, user email/ID, error message, or stack frame..."
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              className="w-full min-h-11 pl-10 pr-9 py-2 bg-background border border-border text-xs font-mono text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
            />
            {searchInput && (
              <button
                type="button"
                aria-label="Clear search query"
                onClick={() => setSearchInput("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-muted-foreground hover:text-foreground cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <select
            aria-label="Filter by severity level"
            value={level}
            onChange={(e) => {
              setLevel(e.target.value as LevelFilter);
              setPage(1);
            }}
            className="min-h-11 px-3.5 py-2 bg-background border border-border text-xs font-bold text-foreground focus:outline-none focus:border-primary cursor-pointer"
          >
            <option value="">All Severities</option>
            <option value="error">Errors Only</option>
            <option value="warn">Warnings (&gt;3s Slow API)</option>
            <option value="info">Info</option>
          </select>
        </div>
      </div>

      {/* Incident Stream */}
      {isLoading ? (
        <div className="bg-card border border-border p-14 flex flex-col items-center justify-center gap-3">
          <Activity className="w-7 h-7 text-rose-600 animate-pulse" />
          <p className="text-xs font-mono font-bold uppercase tracking-wider text-muted-foreground">
            Reading Server Error Ledger...
          </p>
        </div>
      ) : errors.length === 0 ? (
        <div className="bg-card border border-dashed border-border p-12 text-center flex flex-col items-center justify-center gap-3">
          <div className="w-12 h-12 bg-emerald-500/10 border border-emerald-500/25 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
            <CheckCircle2 className="w-6 h-6" />
          </div>
          <div>
            <h4 className="text-sm font-extrabold text-foreground">
              Zero Matching Server Errors
            </h4>
            <p className="text-xs text-muted-foreground mt-1 max-w-md mx-auto">
              {debouncedSearch || level || source !== "server"
                ? "No recorded error logs match your active search or source/severity filters."
                : "No unhandled 5xx API exceptions or Next.js server crashes are currently on record."}
            </p>
          </div>
          {(debouncedSearch || level || source !== "") && (
            <button
              type="button"
              onClick={() => {
                setSearchInput("");
                setDebouncedSearch("");
                setLevel("");
                setSource("");
                setPage(1);
              }}
              className="mt-1 min-h-10 px-4 py-2 bg-muted hover:bg-muted/80 border border-border text-xs font-bold text-foreground cursor-pointer"
            >
              Show All Logs
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {errors.map((err) => {
            const isExpanded = Boolean(expandedIds[err.id]);
            const isContextOpen = Boolean(contextOpenIds[err.id]);
            const sourceMeta = getSourceMeta(err.source);
            const SourceIcon = sourceMeta.icon;
            const topFrame = extractFirstAppStackFrame(err.stack);
            const stackLines = err.stack ? err.stack.split("\n") : [];
            const ipAddress =
              typeof err.context?.ip === "string" ? err.context.ip : null;

            const severityRailClass =
              err.level === "error"
                ? "border-l-rose-600"
                : err.level === "warn"
                  ? "border-l-amber-500"
                  : "border-l-zinc-400";

            const LevelIcon =
              err.level === "error"
                ? AlertOctagon
                : err.level === "warn"
                  ? AlertTriangle
                  : Info;

            return (
              <article
                key={err.id}
                className={cn(
                  "bg-card border border-border border-l-4 transition-colors motion-reduce:transition-none",
                  severityRailClass,
                )}
              >
                <div className="p-4 sm:p-5 space-y-3.5">
                  {/* Row 1: Severity, Source, Status Code, Timestamp, Quick Actions */}
                  <div className="flex flex-wrap items-center justify-between gap-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={cn(
                          "inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-mono font-black uppercase border",
                          err.level === "error"
                            ? "bg-rose-500/10 text-rose-700 dark:text-rose-400 border-rose-500/30"
                            : err.level === "warn"
                              ? "bg-amber-500/10 text-amber-800 dark:text-amber-300 border-amber-500/30"
                              : "bg-zinc-500/10 text-zinc-700 dark:text-zinc-300 border-zinc-500/30",
                        )}
                      >
                        <LevelIcon className="w-3 h-3" />
                        {err.level}
                      </span>

                      <span
                        className={cn(
                          "inline-flex items-center gap-1.5 px-2 py-0.5 text-[10px] font-mono font-bold uppercase border",
                          sourceMeta.badgeClass,
                        )}
                      >
                        <SourceIcon className="w-3 h-3" />
                        {sourceMeta.label}
                      </span>

                      {typeof err.statusCode === "number" && (
                        <span
                          className={cn(
                            "px-2 py-0.5 text-[10px] font-mono font-black border",
                            err.statusCode >= 500
                              ? "bg-rose-600 text-white border-rose-600"
                              : "bg-muted text-foreground border-border",
                          )}
                        >
                          HTTP {err.statusCode}
                        </span>
                      )}

                      {err.requestId && (
                        <span className="text-[11px] font-mono text-muted-foreground">
                          req:{err.requestId.slice(0, 8)}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-3 text-xs">
                      <time
                        dateTime={err.createdAt}
                        title={format(
                          new Date(err.createdAt),
                          "yyyy-MM-dd HH:mm:ss",
                        )}
                        className="font-mono text-[11px] text-muted-foreground"
                      >
                        {formatDistanceToNow(new Date(err.createdAt), {
                          addSuffix: true,
                        })}{" "}
                        · {format(new Date(err.createdAt), "MMM dd, HH:mm:ss")}
                      </time>

                      <button
                        type="button"
                        onClick={() => deleteMutation.mutate(err.id)}
                        disabled={deleteMutation.isPending}
                        title="Dismiss and delete this log entry"
                        aria-label="Delete error log entry"
                        className="p-1.5 text-muted-foreground hover:text-rose-600 hover:bg-rose-500/10 transition-colors cursor-pointer disabled:opacity-40"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Row 2: PILLAR 1 (URL) + PILLAR 2 (USER) side-by-side diagnostic grid */}
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5 bg-muted/40 dark:bg-zinc-900/60 border border-border/80 p-3">
                    {/* Pillar 1: Request URL */}
                    <div className="lg:col-span-7 flex items-start gap-2 min-w-0">
                      <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-muted-foreground shrink-0 pt-0.5">
                        URL
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5 min-w-0 flex-1">
                        {err.method && (
                          <span
                            className={cn(
                              "px-1.5 py-0.5 text-[10px] font-mono font-black uppercase border shrink-0",
                              getMethodBadgeClass(err.method),
                            )}
                          >
                            {err.method}
                          </span>
                        )}
                        <code className="text-xs font-mono font-semibold text-foreground break-all">
                          {err.url || "(No request URL recorded)"}
                        </code>
                        {err.url && (
                          <button
                            type="button"
                            onClick={() =>
                              void copyToClipboard(
                                `${err.method ? `${err.method} ` : ""}${err.url}`,
                                `url-${err.id}`,
                                "Request URL",
                              )
                            }
                            aria-label="Copy request URL"
                            className="p-1 text-muted-foreground hover:text-foreground cursor-pointer shrink-0"
                          >
                            {copiedKey === `url-${err.id}` ? (
                              <Check className="w-3 h-3 text-emerald-500" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Pillar 2: User Identity */}
                    <div className="lg:col-span-5 flex items-start gap-2 lg:border-l lg:border-border/80 lg:pl-3 min-w-0">
                      <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-muted-foreground shrink-0 pt-0.5">
                        User
                      </span>
                      {err.user ? (
                        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                          <User className="w-3.5 h-3.5 text-[#0066FF] shrink-0" />
                          <button
                            type="button"
                            onClick={() =>
                              setSearchInput(err.user?.email || err.user?.id || "")
                            }
                            title="Filter all errors for this user"
                            className="text-xs font-bold text-foreground hover:text-[#0066FF] hover:underline truncate cursor-pointer text-left"
                          >
                            {err.user.name || err.user.email || err.user.id}
                          </button>
                          {err.user.email && err.user.name && (
                            <span className="text-[11px] font-mono text-muted-foreground truncate">
                              ({err.user.email})
                            </span>
                          )}
                          {err.user.role && (
                            <span className="px-1.5 py-0.5 text-[9px] font-mono font-bold uppercase bg-background border border-border text-muted-foreground">
                              {err.user.role}
                            </span>
                          )}
                        </div>
                      ) : (
                        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                          <User className="w-3.5 h-3.5 opacity-60 shrink-0" />
                          <span className="font-medium">
                            Unauthenticated / Anonymous
                          </span>
                          {ipAddress && (
                            <span className="font-mono text-[11px] px-1.5 py-0.5 bg-background border border-border">
                              IP: {ipAddress}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Row 3: Error Message + Top Frame Preview */}
                  <div className="space-y-1.5">
                    <p className="text-sm font-bold font-mono text-foreground break-words leading-snug">
                      {err.message}
                    </p>
                    {!isExpanded && topFrame && (
                      <p className="text-[11px] font-mono text-muted-foreground truncate">
                        ↳ {topFrame}
                      </p>
                    )}
                  </div>

                  {/* Row 4: Stack Trace & Context Action Bar */}
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-border/60">
                    <div className="flex flex-wrap items-center gap-3">
                      <button
                        type="button"
                        aria-expanded={isExpanded}
                        aria-controls={`stack-panel-${err.id}`}
                        onClick={() => toggleExpand(err.id)}
                        className="inline-flex items-center gap-1.5 min-h-9 px-3 py-1.5 bg-zinc-900 hover:bg-zinc-800 text-white dark:bg-zinc-100 dark:hover:bg-zinc-200 dark:text-zinc-950 text-xs font-bold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <Terminal className="w-3.5 h-3.5" />
                        {isExpanded
                          ? "Hide Stack Trace"
                          : err.stack
                            ? `View Stack Trace (${stackLines.length} lines)`
                            : "Inspect Error Details"}
                        {isExpanded ? (
                          <ChevronUp className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" />
                        )}
                      </button>

                      {err.context && Object.keys(err.context).length > 0 && (
                        <button
                          type="button"
                          aria-expanded={isContextOpen}
                          onClick={() => toggleContext(err.id)}
                          className="inline-flex items-center gap-1.5 min-h-9 px-3 py-1.5 bg-background hover:bg-muted border border-border text-xs font-bold text-foreground transition-colors cursor-pointer"
                        >
                          <Code2 className="w-3.5 h-3.5 text-muted-foreground" />
                          {isContextOpen ? "Hide Context JSON" : "Request Context"}
                        </button>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      {err.stack && (
                        <button
                          type="button"
                          onClick={() =>
                            void copyToClipboard(
                              err.stack || "",
                              `stack-${err.id}`,
                              "Stack trace",
                            )
                          }
                          className="inline-flex items-center gap-1.5 min-h-9 px-2.5 py-1 text-xs font-bold text-muted-foreground hover:text-foreground cursor-pointer"
                        >
                          {copiedKey === `stack-${err.id}` ? (
                            <Check className="w-3.5 h-3.5 text-emerald-500" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          Copy Stack
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() =>
                          void copyToClipboard(
                            buildDiagnosticReport(err),
                            `full-${err.id}`,
                            "Full diagnostic report",
                          )
                        }
                        className="inline-flex items-center gap-1.5 min-h-9 px-3 py-1 border border-border bg-background hover:bg-muted text-xs font-bold text-foreground cursor-pointer"
                      >
                        {copiedKey === `full-${err.id}` ? (
                          <Check className="w-3.5 h-3.5 text-emerald-500" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        Copy Full Report
                      </button>
                    </div>
                  </div>

                  {/* Pillar 3 Expanded: Monospace Stack Trace Terminal */}
                  {isExpanded && (
                    <div
                      id={`stack-panel-${err.id}`}
                      className="bg-zinc-950 text-zinc-100 border border-zinc-800 border-l-2 border-l-rose-500 p-4 overflow-x-auto"
                    >
                      <div className="flex items-center justify-between pb-2.5 mb-2.5 border-b border-zinc-800 text-[10px] font-mono uppercase tracking-widest text-zinc-400">
                        <span>Stack Trace · {err.source.toUpperCase()}</span>
                        {err.user && (
                          <span>User ID: {err.user.id}</span>
                        )}
                      </div>

                      {stackLines.length > 0 ? (
                        <ol className="space-y-1 font-mono text-xs leading-relaxed">
                          {stackLines.map((line, idx) => {
                            const isInternalOrVendor =
                              line.includes("node_modules") ||
                              line.includes("node:internal");
                            const isHeadline = idx === 0 && !line.trim().startsWith("at ");
                            return (
                              <li
                                key={`${err.id}-line-${idx}`}
                                className="flex items-start gap-3"
                              >
                                <span className="select-none text-[10px] text-zinc-600 w-6 text-right shrink-0 pt-0.5">
                                  {idx + 1}
                                </span>
                                <span
                                  className={cn(
                                    "whitespace-pre-wrap break-all",
                                    isHeadline
                                      ? "text-rose-300 font-bold"
                                      : isInternalOrVendor
                                        ? "text-zinc-500"
                                        : "text-zinc-100",
                                  )}
                                >
                                  {line}
                                </span>
                              </li>
                            );
                          })}
                        </ol>
                      ) : (
                        <p className="font-mono text-xs text-zinc-400">
                          No stack frames were attached to this log entry.
                        </p>
                      )}
                    </div>
                  )}

                  {/* Sanitized Request Context Inspector */}
                  {isContextOpen && err.context && (
                    <div className="bg-muted/60 dark:bg-zinc-900 border border-border p-3.5 overflow-x-auto">
                      <div className="text-[10px] font-mono font-bold uppercase tracking-wider text-muted-foreground mb-1.5">
                        Sanitized Request Metadata (Headers, Params, Query, User)
                      </div>
                      <pre className="text-[11px] font-mono text-foreground whitespace-pre-wrap break-all leading-relaxed">
                        {JSON.stringify(err.context, null, 2)}
                      </pre>
                    </div>
                  )}
                </div>
              </article>
            );
          })}

          {/* Pagination Bar */}
          {totalPages > 1 && (
            <div className="flex items-center justify-between pt-3 px-1">
              <span className="text-xs font-mono text-muted-foreground">
                Page <strong className="text-foreground">{page}</strong> of{" "}
                <strong className="text-foreground">{totalPages}</strong> (
                {total.toLocaleString()} entries)
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  disabled={page === 1}
                  className="inline-flex items-center gap-1 min-h-10 px-3 py-1.5 bg-card border border-border text-xs font-bold text-foreground hover:bg-muted disabled:opacity-40 cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  Prev
                </button>
                <button
                  type="button"
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  disabled={page === totalPages}
                  className="inline-flex items-center gap-1 min-h-10 px-3 py-1.5 bg-card border border-border text-xs font-bold text-foreground hover:bg-muted disabled:opacity-40 cursor-pointer"
                >
                  Next
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
