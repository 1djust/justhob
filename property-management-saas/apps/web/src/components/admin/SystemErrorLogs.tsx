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
  HelpCircle,
  Info,
  RefreshCw,
  Search,
  Send,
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
import { supabase } from "@/lib/supabase";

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
    clientErrors24h?: number;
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

type ServiceFailureReason =
  | "OUT_OF_CREDIT"
  | "SERVICE_DOWN"
  | "AUTH_OR_CONFIG_ERROR";

interface ServiceAlertIncident {
  id: string;
  service: string;
  serviceLabel: string;
  category: string;
  reason: ServiceFailureReason;
  severity: "critical" | "warning";
  upstreamStatus: number | null;
  diagnosticMessage: string;
  userFacingMessage: string;
  remediation: string;
  fallbackUsed: boolean;
  endpoint: string | null;
  occurrences: number;
  lastSeenAt: string;
}

type AlertWebhookPlatform =
  | "telegram"
  | "discord"
  | "slack"
  | "generic"
  | "unconfigured";

interface AlertChannelsStatus {
  node?: "render-api" | "vercel-edge";
  webhook: {
    configured: boolean;
    platform: AlertWebhookPlatform;
    telegramChatIdConfigured: boolean;
    maskedTarget: string | null;
  };
  email: {
    configured: boolean;
    recipient: string;
  };
}

interface TestAlertChannelResult {
  attempted: boolean;
  delivered: boolean;
  target: string;
  detail: string;
}

interface SingleNodeTestAlertResult {
  node: "render-api" | "vercel-edge";
  timestamp: string;
  webhook: TestAlertChannelResult & { platform: AlertWebhookPlatform };
  email: TestAlertChannelResult;
}

interface DualNodeTestAlertResult {
  render: SingleNodeTestAlertResult | { error: string };
  vercel: SingleNodeTestAlertResult | { error: string };
}

const TELEGRAM_ENV_TEMPLATE =
  "ALERT_WEBHOOK_URL=https://api.telegram.org/bot<YOUR_BOT_TOKEN>/sendMessage?chat_id=<YOUR_CHAT_ID>";

interface ServiceAlertsSnapshot {
  services: Array<{
    id: string;
    label: string;
    state: "healthy" | "degraded" | "down" | "out_of_credit";
  }>;
  incidents: ServiceAlertIncident[];
  hasActiveIssues: boolean;
  channels?: AlertChannelsStatus;
}

type SourceFilter = "" | "server" | "api" | "web-server" | "web" | "mobile";
type LevelFilter = "" | "error" | "warn" | "info";

const SOURCE_OPTIONS: ReadonlyArray<{ id: SourceFilter; label: string }> = [
  { id: "", label: "All Sources" },
  { id: "server", label: "Server Errors (API + SSR)" },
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
      "bg-slate-500/10 text-slate-700 dark:text-slate-300 border-slate-500/25",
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
  if (upper === "CRON") {
    return "bg-[#0A192F] text-slate-100 dark:bg-[#0066FF]/20 dark:text-[#60A5FA] border-slate-700 dark:border-[#3B82F6]/30";
  }
  if (upper === "UPSTREAM") {
    return "bg-amber-500/15 text-amber-900 dark:text-amber-300 border-amber-500/35";
  }
  return "bg-slate-500/10 text-slate-700 dark:text-slate-300 border-slate-500/25";
}

export function SystemErrorLogs(): React.JSX.Element {
  const queryClient = useQueryClient();
  const [page, setPage] = React.useState<number>(1);
  const [source, setSource] = React.useState<SourceFilter>("");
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
  const [showTelegramGuide, setShowTelegramGuide] = React.useState<boolean>(false);
  const [lastTestResult, setLastTestResult] =
    React.useState<DualNodeTestAlertResult | null>(null);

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

  const { data: serviceAlerts, refetch: refetchServiceAlerts } =
    useQuery<ServiceAlertsSnapshot>({
      queryKey: ["super-admin-service-alerts"],
      queryFn: async () => {
        return (await apiFetch(
          `${API_BASE_URL}/api/super-admin/service-alerts`,
          { silent: true },
        )) as ServiceAlertsSnapshot;
      },
      refetchInterval: 30_000,
      retry: false,
    });

  const clearServiceAlertsMutation = useMutation({
    mutationFn: async () => {
      return apiFetch(`${API_BASE_URL}/api/super-admin/service-alerts`, {
        method: "DELETE",
      });
    },
    onSuccess: () => {
      toast.success("Resolved external service alerts cleared");
      void queryClient.invalidateQueries({
        queryKey: ["super-admin-service-alerts"],
      });
    },
  });

  const { data: vercelAlertConfig, refetch: refetchVercelAlertConfig } =
    useQuery<AlertChannelsStatus | null>({
      queryKey: ["super-admin-vercel-alert-config"],
      queryFn: async () => {
        const { data: sessionData } = await supabase.auth.getSession();
        const token = sessionData?.session?.access_token;
        const res = await fetch("/api/ops-alert/test", {
          method: "GET",
          headers: token ? { Authorization: `Bearer ${token}` } : {},
          credentials: "include",
          cache: "no-store",
        });
        if (!res.ok) return null;
        return (await res.json()) as AlertChannelsStatus;
      },
      refetchInterval: 60_000,
      retry: false,
    });

  const testAlertsMutation = useMutation({
    mutationFn: async (): Promise<DualNodeTestAlertResult> => {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData?.session?.access_token;

      const [renderSettled, vercelSettled] = await Promise.allSettled([
        apiFetch(`${API_BASE_URL}/api/super-admin/service-alerts/test`, {
          method: "POST",
          silent: true,
        }) as Promise<SingleNodeTestAlertResult>,
        (async (): Promise<SingleNodeTestAlertResult> => {
          const res = await fetch("/api/ops-alert/test", {
            method: "POST",
            headers: token ? { Authorization: `Bearer ${token}` } : {},
            credentials: "include",
          });
          if (!res.ok) {
            let errMsg = `HTTP ${res.status}`;
            try {
              const body = (await res.json()) as { error?: string };
              if (body?.error) errMsg = body.error;
            } catch {
              // Ignore non-JSON body
            }
            throw new Error(errMsg);
          }
          return (await res.json()) as SingleNodeTestAlertResult;
        })(),
      ]);

      return {
        render:
          renderSettled.status === "fulfilled"
            ? renderSettled.value
            : {
                error:
                  renderSettled.reason instanceof Error
                    ? renderSettled.reason.message
                    : "Render API test failed",
              },
        vercel:
          vercelSettled.status === "fulfilled"
            ? vercelSettled.value
            : {
                error:
                  vercelSettled.reason instanceof Error
                    ? vercelSettled.reason.message
                    : "Vercel Edge test failed",
              },
      };
    },
    onSuccess: (result) => {
      setLastTestResult(result);
      toast.success("Test alert dispatched — review channel delivery results below");
    },
    onError: () => {
      toast.error("Failed to dispatch test alerts");
    },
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
  const clientErrors24h = data?.summary?.clientErrors24h ?? 0;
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
                Server, Cron, Web &amp; Mobile Exceptions with Attributed Users &amp; Stack Traces
              </h3>
            </div>

            <button
              type="button"
              onClick={() => {
                void refetch();
                void refetchHealth();
                void refetchServiceAlerts();
                void refetchVercelAlertConfig();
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

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-3 border-t border-border/70">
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
            <div className="sm:border-l sm:border-border/70 sm:pl-4">
              <span className="block text-[10px] font-mono font-bold uppercase tracking-wider text-muted-foreground">
                Web &amp; Mobile (24h)
              </span>
              <span
                className={cn(
                  "text-2xl font-black font-mono tracking-tight",
                  clientErrors24h > 0
                    ? "text-amber-600 dark:text-amber-400"
                    : "text-emerald-600 dark:text-emerald-400",
                )}
              >
                {clientErrors24h.toLocaleString()}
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
        <div className="lg:col-span-3 bg-[#060B19] text-slate-100 border border-slate-800 rounded-none sm:rounded-sm p-5 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-mono font-bold uppercase tracking-widest text-slate-400">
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
            <div className="text-xs font-mono text-slate-400">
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

          <div className="text-[11px] font-mono text-slate-400 flex items-center justify-between pt-2 border-t border-slate-800">
            <span>API: {healthData?.checks?.api?.toUpperCase() || "UP"}</span>
            <span>
              DB: {healthData?.checks?.database?.toUpperCase() || "CHECKING"}
            </span>
          </div>
        </div>
      </div>

      {/* External Service Health, Alert Channels & Credit Monitor */}
      <div
        aria-label="External Service Health and Alert Channels"
        className={cn(
          "bg-card border border-border rounded-none sm:rounded-sm p-4 space-y-3 border-l-4 shadow-xs",
          serviceAlerts && serviceAlerts.incidents.length > 0
            ? "border-l-amber-500"
            : "border-l-emerald-500",
        )}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              {serviceAlerts && serviceAlerts.incidents.length > 0 ? (
                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
              ) : (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              )}
              <h4 className="text-xs font-mono font-extrabold uppercase tracking-widest text-foreground">
                {serviceAlerts && serviceAlerts.incidents.length > 0
                  ? `External Service Alerts (${serviceAlerts.incidents.length})`
                  : `All ${serviceAlerts?.services.length ?? 12} Monitored External Services Healthy`}
              </h4>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              {(() => {
                const renderWh = serviceAlerts?.channels?.webhook;
                const renderReady = Boolean(
                  renderWh?.configured &&
                    (renderWh.platform !== "telegram" ||
                      renderWh.telegramChatIdConfigured),
                );
                const renderLabel = !renderWh
                  ? "CHECKING"
                  : !renderWh.configured
                    ? "NOT CONFIGURED"
                    : renderWh.platform === "telegram" &&
                        !renderWh.telegramChatIdConfigured
                      ? "MISSING CHAT_ID"
                      : renderWh.platform.toUpperCase();
                return (
                  <button
                    type="button"
                    onClick={() => setShowTelegramGuide((prev) => !prev)}
                    className={cn(
                      "inline-flex items-center gap-1.5 px-2 py-0.5 text-[10px] font-mono font-bold uppercase border cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      renderReady
                        ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30"
                        : "bg-amber-500/10 text-amber-800 dark:text-amber-300 border-amber-500/30",
                    )}
                  >
                    <Server className="w-3 h-3" />
                    Render Webhook: {renderLabel}
                  </button>
                );
              })()}

              {(() => {
                const vercelWh = vercelAlertConfig?.webhook;
                const vercelReady = Boolean(
                  vercelWh?.configured &&
                    (vercelWh.platform !== "telegram" ||
                      vercelWh.telegramChatIdConfigured),
                );
                const vercelLabel = !vercelWh
                  ? "CHECKING"
                  : !vercelWh.configured
                    ? "NOT CONFIGURED"
                    : vercelWh.platform === "telegram" &&
                        !vercelWh.telegramChatIdConfigured
                      ? "MISSING CHAT_ID"
                      : vercelWh.platform.toUpperCase();
                return (
                  <button
                    type="button"
                    onClick={() => setShowTelegramGuide((prev) => !prev)}
                    className={cn(
                      "inline-flex items-center gap-1.5 px-2 py-0.5 text-[10px] font-mono font-bold uppercase border cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      vercelReady
                        ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30"
                        : "bg-amber-500/10 text-amber-800 dark:text-amber-300 border-amber-500/30",
                    )}
                  >
                    <Globe className="w-3 h-3" />
                    Vercel Edge Webhook: {vercelLabel}
                  </button>
                );
              })()}

              <span className="text-[11px] font-mono text-muted-foreground hidden sm:inline">
                Supabase DB/Auth/Storage · Email Chain · OpenAI · Paystack · Render
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowTelegramGuide((prev) => !prev)}
              className="inline-flex items-center gap-1.5 min-h-9 px-3 bg-background hover:bg-muted border border-border text-[11px] font-bold text-foreground transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <HelpCircle className="w-3.5 h-3.5 text-muted-foreground" />
              Telegram Setup
            </button>

            <button
              type="button"
              onClick={() => testAlertsMutation.mutate()}
              disabled={testAlertsMutation.isPending}
              className="inline-flex items-center gap-1.5 min-h-9 px-3.5 bg-[#0066FF] hover:bg-[#0052CC] text-white text-[11px] font-bold border border-[#0066FF] transition-colors cursor-pointer disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0066FF]"
            >
              {testAlertsMutation.isPending ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              {testAlertsMutation.isPending
                ? "Verifying Both Nodes..."
                : "Send Test Alert"}
            </button>

            {serviceAlerts && serviceAlerts.incidents.length > 0 ? (
              <button
                type="button"
                onClick={() => clearServiceAlertsMutation.mutate()}
                disabled={clearServiceAlertsMutation.isPending}
                className="min-h-9 px-3 bg-background hover:bg-muted border border-border text-[11px] font-bold text-foreground transition-colors cursor-pointer disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {clearServiceAlertsMutation.isPending
                  ? "Clearing..."
                  : "Clear Resolved Alerts"}
              </button>
            ) : null}
          </div>
        </div>

        {/* Collapsible 60-Second Telegram BotFather Setup Guide */}
        {showTelegramGuide ? (
          <div
            aria-label="Telegram Bot Setup Guide"
            className="bg-[#060B19] text-slate-100 border border-slate-800 border-l-4 border-l-[#0066FF] p-4 space-y-3"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-[10px] font-mono font-extrabold uppercase tracking-widest text-blue-400">
                  60-Second Setup · Instant Mobile Alerts
                </div>
                <h5 className="text-sm font-bold text-white mt-0.5">
                  Configure Telegram Bot Webhook (Render API + Vercel Edge)
                </h5>
              </div>
              <button
                type="button"
                aria-label="Close Telegram setup guide"
                onClick={() => setShowTelegramGuide(false)}
                className="p-1 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <ol className="space-y-1.5 text-xs text-slate-300 list-decimal list-inside">
              <li>
                Open Telegram, message <span className="font-mono text-white">@BotFather</span>, send{" "}
                <code className="px-1 py-0.5 bg-slate-800 text-blue-300 font-mono">/newbot</code>, and copy your{" "}
                <span className="font-mono text-white">BOT_TOKEN</span>.
              </li>
              <li>
                Start a chat with your new bot and send any message (e.g.{" "}
                <code className="px-1 py-0.5 bg-slate-800 text-blue-300 font-mono">hello</code>), then open{" "}
                <span className="font-mono text-slate-100">https://api.telegram.org/bot&lt;TOKEN&gt;/getUpdates</span>{" "}
                in your browser to copy your numeric <span className="font-mono text-white">chat.id</span>.
              </li>
              <li>
                Add the variable below in <strong>both</strong> Render (<span className="font-mono">apps/api</span>) and Vercel (<span className="font-mono">apps/web</span>), redeploy, and click{" "}
                <strong className="text-white">Send Test Alert</strong>.
              </li>
            </ol>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-1">
              <code className="flex-1 px-3 py-2 bg-[#0D1829] border border-slate-700 text-[11px] font-mono text-emerald-300 break-all">
                {TELEGRAM_ENV_TEMPLATE}
              </code>
              <button
                type="button"
                onClick={() =>
                  void copyToClipboard(
                    TELEGRAM_ENV_TEMPLATE,
                    "telegram-env-template",
                    "Telegram env template",
                  )
                }
                className="inline-flex items-center justify-center gap-1.5 min-h-9 px-3 bg-slate-800 hover:bg-slate-700 border border-slate-600 text-[11px] font-bold text-white cursor-pointer shrink-0"
              >
                {copiedKey === "telegram-env-template" ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                Copy Env Template
              </button>
            </div>
          </div>
        ) : null}

        {/* 4-Path Dual-Node Delivery Verification Matrix */}
        {lastTestResult ? (
          <div
            aria-label="Test Alert Delivery Verification Matrix"
            className="bg-background border border-border p-3.5 space-y-2.5"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-mono font-extrabold uppercase tracking-widest text-foreground">
                Dual-Node Delivery Verification (No Live Counters Modified)
              </span>
              <button
                type="button"
                aria-label="Dismiss test alert results"
                onClick={() => setLastTestResult(null)}
                className="p-0.5 text-muted-foreground hover:text-foreground cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              {(
                [
                  {
                    key: "render-wh",
                    title: "Render API → Webhook",
                    entry:
                      "error" in lastTestResult.render
                        ? {
                            delivered: false,
                            target: "Render API",
                            detail: lastTestResult.render.error,
                          }
                        : lastTestResult.render.webhook,
                  },
                  {
                    key: "render-mail",
                    title: "Render API → Admin Email",
                    entry:
                      "error" in lastTestResult.render
                        ? {
                            delivered: false,
                            target: "Render API",
                            detail: lastTestResult.render.error,
                          }
                        : lastTestResult.render.email,
                  },
                  {
                    key: "vercel-wh",
                    title: "Vercel Edge → Webhook",
                    entry:
                      "error" in lastTestResult.vercel
                        ? {
                            delivered: false,
                            target: "Vercel Edge",
                            detail: lastTestResult.vercel.error,
                          }
                        : lastTestResult.vercel.webhook,
                  },
                  {
                    key: "vercel-mail",
                    title: "Vercel Edge → Direct SMTP",
                    entry:
                      "error" in lastTestResult.vercel
                        ? {
                            delivered: false,
                            target: "Vercel Edge",
                            detail: lastTestResult.vercel.error,
                          }
                        : lastTestResult.vercel.email,
                  },
                ] as const
              ).map((cell) => (
                <div
                  key={cell.key}
                  className={cn(
                    "border border-border border-l-4 p-2.5 space-y-1 bg-card",
                    cell.entry.delivered
                      ? "border-l-emerald-500"
                      : "border-l-amber-500",
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold text-foreground">
                      {cell.title}
                    </span>
                    <span
                      className={cn(
                        "px-1.5 py-0.5 text-[9px] font-mono font-extrabold uppercase border",
                        cell.entry.delivered
                          ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30"
                          : "bg-amber-500/10 text-amber-800 dark:text-amber-300 border-amber-500/30",
                      )}
                    >
                      {cell.entry.delivered ? "PASS" : "CHECK"}
                    </span>
                  </div>
                  <div className="text-[10px] font-mono text-muted-foreground truncate">
                    {cell.entry.target}
                  </div>
                  <div className="text-[11px] text-foreground/90 break-words">
                    {cell.entry.detail}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {/* Active Incident Cards */}
        {serviceAlerts && serviceAlerts.incidents.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
            {serviceAlerts.incidents.map((incident) => {
              const isQuota = incident.reason === "OUT_OF_CREDIT";
              const isConfig = incident.reason === "AUTH_OR_CONFIG_ERROR";
              const badgeLabel = isQuota
                ? "OUT OF CREDIT / QUOTA"
                : isConfig
                  ? "CONFIG / AUTH ERROR"
                  : "SERVICE DOWN";
              const borderClass = isQuota
                ? "border-l-amber-500"
                : "border-l-rose-600";
              const badgeClass = isQuota
                ? "bg-amber-500/10 text-amber-800 dark:text-amber-300 border-amber-500/30"
                : "bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/30";

              return (
                <div
                  key={incident.id}
                  className={cn(
                    "bg-background border border-border border-l-4 p-3.5 space-y-2",
                    borderClass,
                  )}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span
                      className={cn(
                        "inline-flex items-center px-2 py-0.5 text-[10px] font-mono font-extrabold uppercase tracking-wider border",
                        badgeClass,
                      )}
                    >
                      {badgeLabel}
                      {incident.upstreamStatus
                        ? ` · HTTP ${incident.upstreamStatus}`
                        : ""}
                    </span>
                    <span className="text-[10px] font-mono text-muted-foreground">
                      {incident.occurrences}x ·{" "}
                      {formatDistanceToNow(new Date(incident.lastSeenAt), {
                        addSuffix: true,
                      })}
                    </span>
                  </div>

                  <div className="text-sm font-bold text-foreground">
                    {incident.serviceLabel}
                  </div>

                  <div className="text-xs text-muted-foreground">
                    <span className="font-semibold text-foreground">
                      Users see:
                    </span>{" "}
                    {incident.userFacingMessage}
                    {incident.fallbackUsed ? (
                      <span className="ml-1.5 inline-flex items-center px-1.5 py-0.5 text-[10px] font-mono font-bold bg-[#0066FF]/10 text-[#0066FF] dark:text-blue-300 border border-[#0066FF]/25">
                        Fallback active
                      </span>
                    ) : null}
                  </div>

                  <div className="text-[11px] font-mono bg-[#060B19] text-slate-200 px-2.5 py-1.5 break-words border border-slate-800">
                    {incident.diagnosticMessage}
                  </div>

                  <div className="text-[11px] text-foreground/90">
                    <span className="font-bold">Fix:</span>{" "}
                    {incident.remediation}
                  </div>
                </div>
              );
            })}
          </div>
        ) : null}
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
                    ? "bg-[#0A192F] text-white border-[#0A192F] dark:bg-[#0066FF] dark:text-white dark:border-[#0066FF]"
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
              {debouncedSearch || level || source !== ""
                ? "No recorded error logs match your active search or source/severity filters."
                : "No unhandled server, cron, web, or mobile errors are currently on record."}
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
                  : "border-l-slate-400";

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
                              : "bg-slate-500/10 text-slate-700 dark:text-slate-300 border-slate-500/30",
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
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5 bg-muted/40 dark:bg-[#0D1829]/60 border border-border/80 p-3">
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
                        className="inline-flex items-center gap-1.5 min-h-9 px-3 py-1.5 bg-[#0A192F] hover:bg-[#0A192F]/90 text-white dark:bg-[#0066FF] dark:hover:bg-[#0066FF]/90 dark:text-white text-xs font-bold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
                      className="bg-[#060B19] text-slate-100 border border-slate-800 border-l-2 border-l-rose-500 p-4 overflow-x-auto"
                    >
                      <div className="flex items-center justify-between pb-2.5 mb-2.5 border-b border-slate-800 text-[10px] font-mono uppercase tracking-widest text-slate-400">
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
                                <span className="select-none text-[10px] text-slate-600 w-6 text-right shrink-0 pt-0.5">
                                  {idx + 1}
                                </span>
                                <span
                                  className={cn(
                                    "whitespace-pre-wrap break-all",
                                    isHeadline
                                      ? "text-rose-300 font-bold"
                                      : isInternalOrVendor
                                        ? "text-slate-500"
                                        : "text-slate-100",
                                  )}
                                >
                                  {line}
                                </span>
                              </li>
                            );
                          })}
                        </ol>
                      ) : (
                        <p className="font-mono text-xs text-slate-400">
                          No stack frames were attached to this log entry.
                        </p>
                      )}
                    </div>
                  )}

                  {/* Sanitized Request Context Inspector */}
                  {isContextOpen && err.context && (
                    <div className="bg-muted/60 dark:bg-[#0D1829] border border-border p-3.5 overflow-x-auto">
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
