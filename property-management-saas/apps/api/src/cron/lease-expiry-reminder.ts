import cron from "node-cron";
import { FastifyInstance } from "fastify";
import { reportCronFailure } from "../lib/error-reporter";
import {
  reconcileLeaseExpiries,
  type RealtimeEmitter,
} from "../services/lease-expiry-lifecycle";

export function setupLeaseExpiryReminder(fastify: FastifyInstance) {
  // Run every day at 00:30 UTC
  cron.schedule(
    "30 0 * * *",
    async () => {
      console.log("[CRON] Running lease expiry reconciliation & reminders...");

      try {
        const socketServer = (
          fastify as FastifyInstance & { io?: RealtimeEmitter }
        ).io;
        const summary = await reconcileLeaseExpiries({ io: socketServer });
        console.log(
          "[CRON] Lease expiry reconciliation completed:",
          JSON.stringify(summary),
        );
      } catch (error) {
        console.error("[CRON] Lease expiry reminder failed:", error);
        await reportCronFailure("lease-expiry-reminder", error);
      }
    },
    { timezone: "UTC" },
  );
}
