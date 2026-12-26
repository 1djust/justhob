import cron from "node-cron";
import { FastifyInstance } from "fastify";
import { reportCronFailure } from "../lib/error-reporter";
import {
  reconcileWorkspaceSubscriptions,
  type RealtimeEmitter,
} from "../services/subscription-lifecycle";

async function runSubscriptionLifecycleSweep(
  fastify: FastifyInstance,
  trigger: "startup" | "hourly-cron",
): Promise<void> {
  fastify.log.info(
    { trigger },
    "[CRON] Running subscription expiry lifecycle check...",
  );

  try {
    const socketServer = (
      fastify as FastifyInstance & { io?: RealtimeEmitter }
    ).io;
    const summary = await reconcileWorkspaceSubscriptions({
      io: socketServer,
    });

    fastify.log.info(
      { trigger, summary },
      "[CRON] Subscription expiry lifecycle check completed.",
    );
  } catch (err: unknown) {
    fastify.log.error(
      { trigger, err },
      "[CRON] Subscription expiry lifecycle check failed.",
    );
    await reportCronFailure("subscription-expiry-checker", err, { trigger });
  }
}

export function setupSubscriptionExpiryChecker(fastify: FastifyInstance): void {
  // 1. Boot-time catch-up sweep (15s after server boot) so any subscription that
  //    expired while the container was restarting or cold-sleeping is reconciled immediately.
  if (process.env.NODE_ENV !== "test") {
    setTimeout(() => {
      void runSubscriptionLifecycleSweep(fastify, "startup");
    }, 15_000).unref();
  }

  // 2. Hourly sweep at :15 to enforce expirations, 48h grace deadlines, and 7d/1d warnings.
  cron.schedule("15 * * * *", async () => {
    await runSubscriptionLifecycleSweep(fastify, "hourly-cron");
  });
}
