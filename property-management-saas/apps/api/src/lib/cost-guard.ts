import { FastifyReply, FastifyRequest } from "fastify";
import { Prisma } from "@prisma/client";
import { prisma } from "./database";

export type SpendChannel =
  | "email"
  | "email_alert"
  | "auth_email"
  | "openai"
  | "paystack";

const TOTAL_CHANNEL_KEY = "__total__";

const CHANNEL_UNIT_COST_MICROS: Record<SpendChannel, number> = {
  email: 1_000,
  email_alert: 1_000,
  auth_email: 1_000,
  openai: 2_000,
  paystack: 0,
};

const DEFAULT_CHANNEL_CAPS: Record<SpendChannel, number> = {
  email: 400,
  email_alert: 50,
  auth_email: 150,
  openai: 300,
  paystack: 500,
};

const CHANNEL_CAP_ENV_KEYS: Record<SpendChannel, string> = {
  email: "DAILY_CAP_EMAIL",
  email_alert: "DAILY_CAP_EMAIL_ALERT",
  auth_email: "DAILY_CAP_AUTH_EMAIL",
  openai: "DAILY_CAP_OPENAI_CALLS",
  paystack: "DAILY_CAP_PAYSTACK_CALLS",
};

const DEFAULT_DAILY_SPEND_CAP_USD = 5;
const DEFAULT_TIMEZONE = "Africa/Lagos";

export interface LedgerUsageRow {
  channel: string;
  units: number;
  costMicros: number;
}

export interface SpendStore {
  reserve(
    day: string,
    channel: SpendChannel,
    units: number,
    costMicros: number,
    channelCap: number,
    totalCapMicros: number,
  ): Promise<boolean>;
  usage(day: string): Promise<LedgerUsageRow[]>;
}

export class SpendCapExceededError extends Error {
  public readonly statusCode: number = 429;
  public readonly code: string = "DAILY_CAP_REACHED";
  public readonly channel: SpendChannel;

  constructor(
    channel: SpendChannel,
    message: string = "Daily sending limit reached. Please try again tomorrow.",
  ) {
    super(message);
    this.name = "SpendCapExceededError";
    this.channel = channel;
  }
}

class CapDeniedRollbackError extends Error {
  constructor() {
    super("CAP_DENIED_ROLLBACK");
    this.name = "CapDeniedRollbackError";
  }
}

function parseNonNegativeIntEnv(envKey: string, fallback: number): number {
  const raw = process.env[envKey];
  if (raw === undefined || raw.trim() === "") {
    return fallback;
  }
  const parsed = Number(raw.trim());
  if (!Number.isFinite(parsed) || parsed < 0) {
    return fallback;
  }
  return Math.floor(parsed);
}

function parseNonNegativeUsdToMicros(envKey: string, fallbackUsd: number): number {
  const raw = process.env[envKey];
  if (raw === undefined || raw.trim() === "") {
    return Math.round(fallbackUsd * 1_000_000);
  }
  const parsed = Number(raw.trim());
  if (!Number.isFinite(parsed) || parsed < 0) {
    return Math.round(fallbackUsd * 1_000_000);
  }
  return Math.round(parsed * 1_000_000);
}

export function isKillSwitchEnabled(): boolean {
  const raw = process.env.SPEND_KILL_SWITCH;
  return Boolean(raw && raw.trim().toLowerCase() === "true");
}

export function getConfiguredTimezone(): string {
  const tz = process.env.SPEND_CAP_TIMEZONE?.trim();
  return tz && tz.length > 0 ? tz : DEFAULT_TIMEZONE;
}

export function getCurrentSpendDay(now: Date = new Date()): string {
  const timeZone = getConfiguredTimezone();
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(now);
  } catch {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: DEFAULT_TIMEZONE,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(now);
  }
}

export function getChannelDailyCap(channel: SpendChannel): number {
  return parseNonNegativeIntEnv(
    CHANNEL_CAP_ENV_KEYS[channel],
    DEFAULT_CHANNEL_CAPS[channel],
  );
}

export function getTotalDailyCapMicros(): number {
  return parseNonNegativeUsdToMicros(
    "DAILY_SPEND_CAP_USD",
    DEFAULT_DAILY_SPEND_CAP_USD,
  );
}

export function getChannelUnitCostMicros(channel: SpendChannel): number {
  return CHANNEL_UNIT_COST_MICROS[channel];
}

let ensuredLedgerPromise: Promise<void> | null = null;

export function ensureDailySpendLedger(): Promise<void> {
  if (!ensuredLedgerPromise) {
    ensuredLedgerPromise = (async (): Promise<void> => {
      try {
        if (typeof prisma.$executeRawUnsafe !== "function") {
          return;
        }
        await prisma.$executeRawUnsafe(
          `CREATE TABLE IF NOT EXISTS "DailySpendLedger" ("day" DATE NOT NULL, "channel" TEXT NOT NULL, "units" INTEGER NOT NULL DEFAULT 0, "costMicros" BIGINT NOT NULL DEFAULT 0, "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY ("day","channel"))`,
        );
        await prisma.$executeRawUnsafe(
          `ALTER TABLE "DailySpendLedger" ENABLE ROW LEVEL SECURITY`,
        );
      } catch (err: unknown) {
        ensuredLedgerPromise = null;
        throw err;
      }
    })();
  }
  return ensuredLedgerPromise;
}

export class PostgresSpendStore implements SpendStore {
  public async reserve(
    day: string,
    channel: SpendChannel,
    units: number,
    costMicros: number,
    channelCap: number,
    totalCapMicros: number,
  ): Promise<boolean> {
    if (units <= 0) {
      return true;
    }
    if (units > channelCap || costMicros > totalCapMicros) {
      return false;
    }

    await ensureDailySpendLedger();

    try {
      await prisma.$transaction(async (tx) => {
        const channelRows = await tx.$queryRaw<Array<{ units: number | bigint }>>(
          Prisma.sql`
            INSERT INTO "DailySpendLedger" ("day", "channel", "units", "costMicros", "updatedAt")
            VALUES (CAST(${day} AS DATE), ${channel}, ${units}, CAST(${costMicros} AS BIGINT), NOW())
            ON CONFLICT ("day", "channel") DO UPDATE SET
              "units" = "DailySpendLedger"."units" + EXCLUDED."units",
              "costMicros" = "DailySpendLedger"."costMicros" + EXCLUDED."costMicros",
              "updatedAt" = NOW()
            WHERE "DailySpendLedger"."units" + EXCLUDED."units" <= ${channelCap}
            RETURNING "units"
          `,
        );

        if (channelRows.length === 0 || Number(channelRows[0].units) > channelCap) {
          throw new CapDeniedRollbackError();
        }

        const totalRows = await tx.$queryRaw<Array<{ costMicros: number | bigint }>>(
          Prisma.sql`
            INSERT INTO "DailySpendLedger" ("day", "channel", "units", "costMicros", "updatedAt")
            VALUES (CAST(${day} AS DATE), ${TOTAL_CHANNEL_KEY}, ${units}, CAST(${costMicros} AS BIGINT), NOW())
            ON CONFLICT ("day", "channel") DO UPDATE SET
              "units" = "DailySpendLedger"."units" + EXCLUDED."units",
              "costMicros" = "DailySpendLedger"."costMicros" + EXCLUDED."costMicros",
              "updatedAt" = NOW()
            WHERE "DailySpendLedger"."costMicros" + EXCLUDED."costMicros" <= CAST(${totalCapMicros} AS BIGINT)
            RETURNING "costMicros"
          `,
        );

        if (
          totalRows.length === 0 ||
          Number(totalRows[0].costMicros) > totalCapMicros
        ) {
          throw new CapDeniedRollbackError();
        }
      });

      return true;
    } catch (err: unknown) {
      if (err instanceof CapDeniedRollbackError) {
        return false;
      }
      throw err;
    }
  }

  public async usage(day: string): Promise<LedgerUsageRow[]> {
    await ensureDailySpendLedger();
    const rows = await prisma.$queryRaw<
      Array<{ channel: string; units: number | bigint; costMicros: number | bigint }>
    >(
      Prisma.sql`
        SELECT "channel", "units", "costMicros"
        FROM "DailySpendLedger"
        WHERE "day" = CAST(${day} AS DATE)
      `,
    );

    return rows.map((row) => ({
      channel: row.channel,
      units: Number(row.units),
      costMicros: Number(row.costMicros),
    }));
  }
}

export class MemorySpendStore implements SpendStore {
  private readonly ledger = new Map<string, { units: number; costMicros: number }>();

  public async reserve(
    day: string,
    channel: SpendChannel,
    units: number,
    costMicros: number,
    channelCap: number,
    totalCapMicros: number,
  ): Promise<boolean> {
    if (units <= 0) {
      return true;
    }
    if (units > channelCap || costMicros > totalCapMicros) {
      return false;
    }

    const channelKey = `${day}|${channel}`;
    const totalKey = `${day}|${TOTAL_CHANNEL_KEY}`;

    const existingChannel = this.ledger.get(channelKey) ?? {
      units: 0,
      costMicros: 0,
    };
    const existingTotal = this.ledger.get(totalKey) ?? {
      units: 0,
      costMicros: 0,
    };

    const nextChannelUnits = existingChannel.units + units;
    const nextTotalCostMicros = existingTotal.costMicros + costMicros;

    if (nextChannelUnits > channelCap || nextTotalCostMicros > totalCapMicros) {
      return false;
    }

    this.ledger.set(channelKey, {
      units: nextChannelUnits,
      costMicros: existingChannel.costMicros + costMicros,
    });
    this.ledger.set(totalKey, {
      units: existingTotal.units + units,
      costMicros: nextTotalCostMicros,
    });

    return true;
  }

  public async usage(day: string): Promise<LedgerUsageRow[]> {
    const prefix = `${day}|`;
    const rows: LedgerUsageRow[] = [];
    for (const [key, entry] of this.ledger.entries()) {
      if (key.startsWith(prefix)) {
        rows.push({
          channel: key.slice(prefix.length),
          units: entry.units,
          costMicros: entry.costMicros,
        });
      }
    }
    return rows;
  }
}

const defaultPostgresStore = new PostgresSpendStore();
let testingSpendStore: SpendStore | null = null;
const loggedCapEvents = new Set<string>();

export function setSpendStoreForTesting(store: SpendStore | null): void {
  testingSpendStore = store;
  loggedCapEvents.clear();
}

function getActiveSpendStore(): SpendStore {
  return testingSpendStore ?? defaultPostgresStore;
}

const CHANNEL_ALERT_SERVICE_MAP: Record<
  SpendChannel,
  "email_all" | "openai" | "paystack"
> = {
  email: "email_all",
  email_alert: "email_all",
  auth_email: "email_all",
  openai: "openai",
  paystack: "paystack",
};

function recordCapReachedAuditOnce(
  channel: SpendChannel,
  day: string,
  cause: "cap_reached" | "kill_switch" | "store_error" = "cap_reached",
  rawStoreErr?: unknown,
): void {
  const dedupeKey = `${day}:${channel}:${cause}`;
  if (loggedCapEvents.has(dedupeKey)) {
    return;
  }
  loggedCapEvents.add(dedupeKey);

  // Skip DB security log write & alert dispatch when an in-memory test store is active so unit tests remain offline.
  if (testingSpendStore !== null) {
    return;
  }

  import("./external-service-alerts")
    .then(({ reportExternalServiceIssue }) => {
      if (cause === "store_error") {
        return reportExternalServiceIssue({
          service: "supabase_postgres",
          reason: "SERVICE_DOWN",
          rawError: rawStoreErr,
          diagnosticMessage: `DailySpendLedger database error while reserving "${channel}" budget (failed closed).`,
        });
      }
      return reportExternalServiceIssue({
        service: CHANNEL_ALERT_SERVICE_MAP[channel],
        reason: "OUT_OF_CREDIT",
        diagnosticMessage:
          cause === "kill_switch"
            ? `SPEND_KILL_SWITCH=true blocked outbound "${channel}" spend on ${day}.`
            : `DailySpendLedger daily spend cap reached for channel "${channel}" on ${day}.`,
        fallbackUsed: channel === "openai" || channel === "paystack",
      });
    })
    .catch((err: unknown) => {
      console.error("[CostGuard] Failed to dispatch external service cap alert:", err);
    });

  // Dynamic import avoids circular dependency with SecurityService -> mailer -> cost-guard.
  import("../services/security")
    .then(({ SecurityService }) =>
      SecurityService.logEvent("system", "DAILY_SPEND_CAP_REACHED", {
        channel,
        day,
        cause,
      }),
    )
    .catch((err: unknown) => {
      console.error("[CostGuard] Failed to log DAILY_SPEND_CAP_REACHED event:", err);
    });
}

export async function reserveSpend(
  channel: SpendChannel,
  units: number = 1,
): Promise<void> {
  const day = getCurrentSpendDay();

  if (isKillSwitchEnabled()) {
    recordCapReachedAuditOnce(channel, day, "kill_switch");
    throw new SpendCapExceededError(
      channel,
      "This service is temporarily paused for scheduled cost protection. Please try again later.",
    );
  }

  const channelCap = getChannelDailyCap(channel);
  const totalCapMicros = getTotalDailyCapMicros();
  const costMicros = getChannelUnitCostMicros(channel) * units;

  let allowed = false;
  try {
    allowed = await getActiveSpendStore().reserve(
      day,
      channel,
      units,
      costMicros,
      channelCap,
      totalCapMicros,
    );
  } catch (err: unknown) {
    // Fail closed on store/database errors so an outage cannot allow unbounded spend.
    console.error(
      `[CostGuard] Store error while reserving spend for channel "${channel}" (failing closed):`,
      err,
    );
    recordCapReachedAuditOnce(channel, day, "store_error", err);
    throw new SpendCapExceededError(channel);
  }

  if (!allowed) {
    recordCapReachedAuditOnce(channel, day, "cap_reached");
    throw new SpendCapExceededError(channel);
  }
}

export async function isSpendAvailable(channel: SpendChannel): Promise<boolean> {
  if (isKillSwitchEnabled()) {
    return false;
  }

  const channelCap = getChannelDailyCap(channel);
  const totalCapMicros = getTotalDailyCapMicros();
  const unitCost = getChannelUnitCostMicros(channel);

  if (channelCap < 1 || unitCost > totalCapMicros) {
    return false;
  }

  const day = getCurrentSpendDay();
  try {
    const rows = await getActiveSpendStore().usage(day);
    const channelRow = rows.find((r) => r.channel === channel);
    const totalRow = rows.find((r) => r.channel === TOTAL_CHANNEL_KEY);

    const usedUnits = channelRow?.units ?? 0;
    const usedTotalMicros = totalRow?.costMicros ?? 0;

    return (
      usedUnits + 1 <= channelCap && usedTotalMicros + unitCost <= totalCapMicros
    );
  } catch (err: unknown) {
    console.error(
      `[CostGuard] Store error while peeking spend availability for "${channel}" (failing closed):`,
      err,
    );
    return false;
  }
}

export interface SpendUsageSummary {
  day: string;
  timezone: string;
  killSwitch: boolean;
  totalCapMicros: number;
  totalCapUsd: number;
  totalSpentMicros: number;
  totalSpentUsd: number;
  channels: Record<
    SpendChannel,
    {
      units: number;
      cap: number;
      remainingUnits: number;
      costMicros: number;
      costUsd: number;
    }
  >;
}

export async function getSpendUsage(): Promise<SpendUsageSummary> {
  const day = getCurrentSpendDay();
  const timezone = getConfiguredTimezone();
  const killSwitch = isKillSwitchEnabled();
  const totalCapMicros = getTotalDailyCapMicros();
  const rows = await getActiveSpendStore().usage(day);

  const byChannel = new Map<string, LedgerUsageRow>();
  for (const row of rows) {
    byChannel.set(row.channel, row);
  }

  const allChannels: SpendChannel[] = [
    "email",
    "email_alert",
    "auth_email",
    "openai",
    "paystack",
  ];

  const channelsSummary = {} as SpendUsageSummary["channels"];
  for (const ch of allChannels) {
    const row = byChannel.get(ch);
    const units = row?.units ?? 0;
    const costMicros = row?.costMicros ?? 0;
    const cap = getChannelDailyCap(ch);
    channelsSummary[ch] = {
      units,
      cap,
      remainingUnits: Math.max(0, cap - units),
      costMicros,
      costUsd: Number((costMicros / 1_000_000).toFixed(6)),
    };
  }

  const totalRow = byChannel.get(TOTAL_CHANNEL_KEY);
  const totalSpentMicros = totalRow?.costMicros ?? 0;

  return {
    day,
    timezone,
    killSwitch,
    totalCapMicros,
    totalCapUsd: Number((totalCapMicros / 1_000_000).toFixed(6)),
    totalSpentMicros,
    totalSpentUsd: Number((totalSpentMicros / 1_000_000).toFixed(6)),
    channels: channelsSummary,
  };
}

export interface RateWindow {
  max: number;
  windowSec: number;
}

export interface CostlyAction {
  perUser: RateWindow[];
  perIp: RateWindow[];
  channel?: SpendChannel;
}

export const COSTLY_ACTIONS = {
  "auth.register": {
    perUser: [{ max: 3, windowSec: 3600 }],
    perIp: [{ max: 10, windowSec: 3600 }],
    channel: "auth_email",
  },
  "auth.resend-otp": {
    perUser: [{ max: 5, windowSec: 3600 }],
    perIp: [{ max: 15, windowSec: 3600 }],
    channel: "auth_email",
  },
  "auth.reset-password": {
    perUser: [{ max: 3, windowSec: 3600 }],
    perIp: [{ max: 10, windowSec: 3600 }],
    channel: "auth_email",
  },
  "auth.onboard-manager": {
    perUser: [{ max: 5, windowSec: 3600 }],
    perIp: [{ max: 20, windowSec: 3600 }],
    channel: "email",
  },
  "workspace.create": {
    perUser: [{ max: 5, windowSec: 86400 }],
    perIp: [{ max: 20, windowSec: 86400 }],
    channel: "email",
  },
  "tenant.create": {
    perUser: [
      { max: 60, windowSec: 3600 },
      { max: 200, windowSec: 86400 },
    ],
    perIp: [{ max: 120, windowSec: 3600 }],
    channel: "email",
  },
  "invite.resend": {
    perUser: [
      { max: 10, windowSec: 3600 },
      { max: 50, windowSec: 86400 },
    ],
    perIp: [{ max: 30, windowSec: 3600 }],
    channel: "email",
  },
  "lease.workflow": {
    perUser: [{ max: 30, windowSec: 3600 }],
    perIp: [{ max: 60, windowSec: 3600 }],
    channel: "email",
  },
  "owner.write": {
    perUser: [{ max: 20, windowSec: 3600 }],
    perIp: [{ max: 60, windowSec: 3600 }],
    channel: "email",
  },
  "property.write": {
    perUser: [{ max: 60, windowSec: 3600 }],
    perIp: [{ max: 120, windowSec: 3600 }],
    channel: "email",
  },
  "payment.review": {
    perUser: [{ max: 120, windowSec: 3600 }],
    perIp: [{ max: 240, windowSec: 3600 }],
    channel: "email",
  },
  "payment.remind": {
    perUser: [
      { max: 20, windowSec: 3600 },
      { max: 100, windowSec: 86400 },
    ],
    perIp: [{ max: 60, windowSec: 3600 }],
    channel: "email",
  },
  "maintenance.update": {
    perUser: [{ max: 120, windowSec: 3600 }],
    perIp: [{ max: 240, windowSec: 3600 }],
  },
  "ai.triage": {
    perUser: [
      { max: 20, windowSec: 3600 },
      { max: 100, windowSec: 86400 },
    ],
    perIp: [{ max: 40, windowSec: 3600 }],
  },
  "bank.resolve": {
    perUser: [
      { max: 30, windowSec: 3600 },
      { max: 200, windowSec: 86400 },
    ],
    perIp: [{ max: 60, windowSec: 3600 }],
  },
  "upload.presign": {
    perUser: [{ max: 120, windowSec: 3600 }],
    perIp: [{ max: 240, windowSec: 3600 }],
  },
  "admin.bulk": {
    perUser: [{ max: 5, windowSec: 3600 }],
    perIp: [{ max: 10, windowSec: 3600 }],
    channel: "email",
  },
  "admin.review": {
    perUser: [{ max: 60, windowSec: 3600 }],
    perIp: [{ max: 120, windowSec: 3600 }],
  },
  "cron.webhook": {
    perUser: [],
    perIp: [{ max: 30, windowSec: 3600 }],
  },
} satisfies Record<string, CostlyAction>;

export type CostlyActionName = keyof typeof COSTLY_ACTIONS;

interface WindowCounter {
  count: number;
  resetAt: number;
}

const MAX_RATE_BUCKETS = 50_000;
const rateBuckets = new Map<string, WindowCounter>();

setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of rateBuckets.entries()) {
    if (entry.resetAt <= now) {
      rateBuckets.delete(key);
    }
  }
}, 5 * 60 * 1000).unref();

export function resetRateLimitsForTesting(): void {
  rateBuckets.clear();
  loggedCapEvents.clear();
}

function setBucketEntry(key: string, entry: WindowCounter): void {
  if (!rateBuckets.has(key) && rateBuckets.size >= MAX_RATE_BUCKETS) {
    const oldestKey = rateBuckets.keys().next().value;
    if (oldestKey !== undefined) {
      rateBuckets.delete(oldestKey);
    }
  }
  rateBuckets.set(key, entry);
}

function extractUserRateKey(request: FastifyRequest): string | null {
  if (request.userId && request.userId.trim().length > 0) {
    return request.userId.trim();
  }
  if (request.body && typeof request.body === "object") {
    const maybeEmail = (request.body as Record<string, unknown>).email;
    if (typeof maybeEmail === "string" && maybeEmail.trim().length > 0) {
      return maybeEmail.trim().toLowerCase();
    }
  }
  return null;
}

interface PendingBucketCheck {
  bucketKey: string;
  scope: "user" | "ip";
  window: RateWindow;
  existing: WindowCounter | undefined;
}

export function costGuard(
  actionName: CostlyActionName,
): (request: FastifyRequest, reply: FastifyReply) => Promise<void> {
  const config: CostlyAction = COSTLY_ACTIONS[actionName];

  return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const now = Date.now();
    const userKey = extractUserRateKey(request);
    const ipKey = request.ip || "unknown";

    const checks: PendingBucketCheck[] = [];

    if (userKey !== null) {
      for (const win of config.perUser) {
        const bucketKey = `${actionName}|u|${userKey}|${win.windowSec}`;
        const cur = rateBuckets.get(bucketKey);
        checks.push({
          bucketKey,
          scope: "user",
          window: win,
          existing: cur && cur.resetAt > now ? cur : undefined,
        });
      }
    }

    for (const win of config.perIp) {
      const bucketKey = `${actionName}|ip|${ipKey}|${win.windowSec}`;
      const cur = rateBuckets.get(bucketKey);
      checks.push({
        bucketKey,
        scope: "ip",
        window: win,
        existing: cur && cur.resetAt > now ? cur : undefined,
      });
    }

    // Check every window before incrementing so blocked requests do not consume sibling windows.
    for (const check of checks) {
      const currentCount = check.existing?.count ?? 0;
      if (currentCount >= check.window.max) {
        const resetAt = check.existing?.resetAt ?? now + check.window.windowSec * 1000;
        const retryAfterSec = Math.max(1, Math.ceil((resetAt - now) / 1000));
        reply.header("Retry-After", String(retryAfterSec));
        await reply.status(429).send({
          success: false,
          error: {
            message: `Too many requests for this action. Try again in ${retryAfterSec}s.`,
            code: "RATE_LIMITED",
            details: {
              action: actionName,
              scope: check.scope,
              retryAfterSec,
            },
          },
        });
        return;
      }
    }

    // Check channel daily spend cap availability before mutating counters or running the handler.
    if (config.channel) {
      const available = await isSpendAvailable(config.channel);
      if (!available) {
        await reply.status(429).send({
          success: false,
          error: {
            message: "Daily sending limit reached. Please try again tomorrow.",
            code: "DAILY_CAP_REACHED",
            details: {
              action: actionName,
              channel: config.channel,
            },
          },
        });
        return;
      }
    }

    // All checks passed — increment every window counter.
    for (const check of checks) {
      if (check.existing) {
        check.existing.count += 1;
      } else {
        setBucketEntry(check.bucketKey, {
          count: 1,
          resetAt: now + check.window.windowSec * 1000,
        });
      }
    }
  };
}
