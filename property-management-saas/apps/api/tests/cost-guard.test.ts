import Fastify from "fastify";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  costGuard,
  getSpendUsage,
  isSpendAvailable,
  MemorySpendStore,
  reserveSpend,
  resetRateLimitsForTesting,
  setSpendStoreForTesting,
  SpendCapExceededError,
  type SpendChannel,
  type SpendStore,
} from "../src/lib/cost-guard";

const ENV_KEYS = [
  "DAILY_CAP_EMAIL",
  "DAILY_CAP_EMAIL_ALERT",
  "DAILY_CAP_AUTH_EMAIL",
  "DAILY_CAP_OPENAI_CALLS",
  "DAILY_CAP_PAYSTACK_CALLS",
  "DAILY_SPEND_CAP_USD",
  "SPEND_CAP_TIMEZONE",
  "SPEND_KILL_SWITCH",
] as const;

describe("Cost Guard: Daily Spending Cap & Per-User / Per-IP Rate Limiter", () => {
  const savedEnv: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};

  beforeEach(() => {
    for (const key of ENV_KEYS) {
      savedEnv[key] = process.env[key];
      delete process.env[key];
    }
    setSpendStoreForTesting(new MemorySpendStore());
    resetRateLimitsForTesting();
  });

  afterEach(() => {
    for (const key of ENV_KEYS) {
      const prev = savedEnv[key];
      if (prev === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = prev;
      }
    }
    setSpendStoreForTesting(null);
    resetRateLimitsForTesting();
    vi.restoreAllMocks();
  });

  it("allows reserveSpend calls up to DAILY_CAP_EMAIL and hard-stops on the next call", async () => {
    // Arrange
    process.env.DAILY_CAP_EMAIL = "3";

    // Act
    await reserveSpend("email");
    await reserveSpend("email");
    await reserveSpend("email");

    // Assert
    await expect(reserveSpend("email")).rejects.toSatisfy((err: unknown) => {
      expect(err).toBeInstanceOf(SpendCapExceededError);
      const capErr = err as SpendCapExceededError;
      expect(capErr.statusCode).toBe(429);
      expect(capErr.code).toBe("DAILY_CAP_REACHED");
      expect(capErr.channel).toBe("email");
      return true;
    });
  });

  it("trips the USD money cap before the unit cap and rolls back the channel counter on rejection", async () => {
    // Arrange: $0.002 total cap allows 2 emails ($0.001 each) even though unit cap is 400
    process.env.DAILY_CAP_EMAIL = "400";
    process.env.DAILY_SPEND_CAP_USD = "0.002";

    // Act
    await reserveSpend("email");
    await reserveSpend("email");

    // Assert: 3rd email exceeds $0.002 total budget
    await expect(reserveSpend("email")).rejects.toBeInstanceOf(
      SpendCapExceededError,
    );

    const summary = await getSpendUsage();
    expect(summary.channels.email.units).toBe(2);
    expect(summary.totalSpentMicros).toBe(2_000);
  });

  it("denies every channel immediately when SPEND_KILL_SWITCH=true", async () => {
    // Arrange
    process.env.SPEND_KILL_SWITCH = "true";
    const channels: SpendChannel[] = [
      "email",
      "email_alert",
      "auth_email",
      "openai",
      "paystack",
    ];

    // Act & Assert
    for (const ch of channels) {
      expect(await isSpendAvailable(ch)).toBe(false);
      await expect(reserveSpend(ch)).rejects.toBeInstanceOf(
        SpendCapExceededError,
      );
    }
  });

  it("fails closed with SpendCapExceededError when the underlying spend store throws", async () => {
    // Arrange
    const failingStore: SpendStore = {
      reserve: async () => {
        throw new Error("Simulated Postgres connection timeout");
      },
      usage: async () => {
        throw new Error("Simulated Postgres connection timeout");
      },
    };
    setSpendStoreForTesting(failingStore);
    vi.spyOn(console, "error").mockImplementation(() => {});

    // Act & Assert
    expect(await isSpendAvailable("email")).toBe(false);
    await expect(reserveSpend("email")).rejects.toBeInstanceOf(
      SpendCapExceededError,
    );
  });

  it("isolates email_alert budget from transactional email budget", async () => {
    // Arrange
    process.env.DAILY_CAP_EMAIL_ALERT = "1";
    process.env.DAILY_CAP_EMAIL = "3";

    // Act: exhaust security alert budget
    await reserveSpend("email_alert");
    await expect(reserveSpend("email_alert")).rejects.toBeInstanceOf(
      SpendCapExceededError,
    );

    // Assert: transactional email budget remains available
    expect(await isSpendAvailable("email")).toBe(true);
    await expect(reserveSpend("email")).resolves.toBeUndefined();
  });

  it("enforces per-user, per-IP, and body-email rate limits with Retry-After headers", async () => {
    // Arrange
    const fastify = Fastify();

    fastify.post(
      "/remind",
      {
        preHandler: [
          async (request) => {
            const headerUid = request.headers["x-test-user"];
            if (typeof headerUid === "string" && headerUid.length > 0) {
              request.userId = headerUid;
            }
          },
          costGuard("payment.remind"),
        ],
      },
      async () => ({ ok: true }),
    );

    fastify.post(
      "/reset-password",
      {
        preHandler: costGuard("auth.reset-password"),
      },
      async () => ({ ok: true }),
    );

    await fastify.ready();

    try {
      // Act 1: 20 requests for user-1 pass (payment.remind perUser = 20/h)
      for (let i = 0; i < 20; i++) {
        const res = await fastify.inject({
          method: "POST",
          url: "/remind",
          remoteAddress: "198.51.100.10",
          headers: { "x-test-user": "user-1" },
        });
        expect(res.statusCode).toBe(200);
      }

      // Assert 1: 21st request for user-1 returns 429 RATE_LIMITED (scope: "user")
      const userBlocked = await fastify.inject({
        method: "POST",
        url: "/remind",
        remoteAddress: "198.51.100.10",
        headers: { "x-test-user": "user-1" },
      });
      expect(userBlocked.statusCode).toBe(429);
      expect(Number(userBlocked.headers["retry-after"])).toBeGreaterThan(0);
      const userBlockedBody = JSON.parse(userBlocked.body);
      expect(userBlockedBody.error.code).toBe("RATE_LIMITED");
      expect(userBlockedBody.error.details.scope).toBe("user");

      // Act 2: Rotate users from the same IP (198.51.100.10 already used 20 of 60 perIp budget)
      for (let i = 0; i < 20; i++) {
        const res = await fastify.inject({
          method: "POST",
          url: "/remind",
          remoteAddress: "198.51.100.10",
          headers: { "x-test-user": "user-2" },
        });
        expect(res.statusCode).toBe(200);
      }
      for (let i = 0; i < 20; i++) {
        const res = await fastify.inject({
          method: "POST",
          url: "/remind",
          remoteAddress: "198.51.100.10",
          headers: { "x-test-user": "user-3" },
        });
        expect(res.statusCode).toBe(200);
      }

      // Assert 2: 61st request from 198.51.100.10 with a fresh user-4 hits per-IP limit (60/h)
      const ipBlocked = await fastify.inject({
        method: "POST",
        url: "/remind",
        remoteAddress: "198.51.100.10",
        headers: { "x-test-user": "user-4" },
      });
      expect(ipBlocked.statusCode).toBe(429);
      expect(Number(ipBlocked.headers["retry-after"])).toBeGreaterThan(0);
      const ipBlockedBody = JSON.parse(ipBlocked.body);
      expect(ipBlockedBody.error.code).toBe("RATE_LIMITED");
      expect(ipBlockedBody.error.details.scope).toBe("ip");

      // Act & Assert 3: Unauthenticated auth.reset-password keys per-user on body.email (3/h)
      for (let i = 0; i < 3; i++) {
        const res = await fastify.inject({
          method: "POST",
          url: "/reset-password",
          remoteAddress: "203.0.113.5",
          payload: { email: "  TargetUser@Example.com " },
        });
        expect(res.statusCode).toBe(200);
      }

      const emailBlocked = await fastify.inject({
        method: "POST",
        url: "/reset-password",
        remoteAddress: "203.0.113.5",
        payload: { email: "targetuser@example.com" },
      });
      expect(emailBlocked.statusCode).toBe(429);
      const emailBlockedBody = JSON.parse(emailBlocked.body);
      expect(emailBlockedBody.error.code).toBe("RATE_LIMITED");
      expect(emailBlockedBody.error.details.scope).toBe("user");

      // Another email from the same IP still succeeds (IP limit is 10/h)
      const otherEmailOk = await fastify.inject({
        method: "POST",
        url: "/reset-password",
        remoteAddress: "203.0.113.5",
        payload: { email: "other@example.com" },
      });
      expect(otherEmailOk.statusCode).toBe(200);
    } finally {
      await fastify.close();
    }
  });

  it("blocks guarded routes with 429 DAILY_CAP_REACHED when the channel budget is exhausted", async () => {
    // Arrange
    process.env.DAILY_CAP_EMAIL = "1";
    await reserveSpend("email");

    const fastify = Fastify();
    fastify.post(
      "/remind",
      {
        preHandler: [
          async (request) => {
            request.userId = "manager-1";
          },
          costGuard("payment.remind"),
        ],
      },
      async () => ({ ok: true }),
    );
    await fastify.ready();

    try {
      // Act
      const res = await fastify.inject({
        method: "POST",
        url: "/remind",
        remoteAddress: "198.51.100.77",
      });

      // Assert
      expect(res.statusCode).toBe(429);
      const body = JSON.parse(res.body);
      expect(body.error.code).toBe("DAILY_CAP_REACHED");
      expect(body.error.details.channel).toBe("email");
    } finally {
      await fastify.close();
    }
  });
});
