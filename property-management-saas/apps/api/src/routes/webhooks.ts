import { FastifyInstance } from "fastify";
import { prisma } from "../lib/database";
import { RemitaService } from "../services/remita";
import { reportExternalServiceIssue } from "../lib/external-service-alerts";
import { Type, Static } from "@sinclair/typebox";
import { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import crypto from "crypto";
import { SecurityService } from "../services/security";

export default async function webhookRoutes(fastify: FastifyInstance) {
  const server = fastify.withTypeProvider<TypeBoxTypeProvider>();

  // Receive Supabase Auth Database Webhooks
  server.post("/supabase-auth", { schema: {} }, async (request, reply) => {
    try {
      const authHeader = String(request.headers.authorization || "");
      const expectedSecret = (process.env.SUPABASE_WEBHOOK_SECRET || "").trim();

      // Security: Fail CLOSED and use timing-safe comparison
      if (!expectedSecret) {
        return reply.status(401).send({ error: "Unauthorized" });
      }
      const authBuffer = Buffer.from(authHeader);
      const expectedBuffer = Buffer.from(`Bearer ${expectedSecret}`);
      if (
        authBuffer.length !== expectedBuffer.length ||
        !crypto.timingSafeEqual(authBuffer, expectedBuffer)
      ) {
        return reply.status(401).send({ error: "Unauthorized" });
      }

      const body = request.body as any;
      if (body?.type === "INSERT" && body?.table === "audit_log_entries") {
        const record = body.record;

        // Supabase logs errors here
        if (record?.payload?.error || record?.payload?.code) {
          await SecurityService.logEvent(
            record.ip_address || "unknown",
            "FAILED_LOGIN",
            record.payload,
          );
        }
      }

      return reply.send({ success: true });
    } catch (err) {
      request.log.error({ err }, "[Supabase Webhook Error]");
      return reply.status(500).send({ error: "Webhook processing failed" });
    }
  });

  // Receive Remita Payment Webhooks
  server.post("/remita", { schema: {} }, async (request, reply) => {
    try {
      // Security: Verify HMAC signature to prevent webhook spoofing
      const signature =
        request.headers["x-remita-signature"] ||
        request.headers["x-paystack-signature"]; // depending on exact header used by provider
      const rawBody = request.rawBody ?? JSON.stringify(request.body);
      const secret = process.env.REMITA_SECRET || process.env.WEBHOOK_SECRET;

      if (!signature || !secret) {
        request.log.warn("[Webhook] Missing signature or secret key");
        return reply.status(401).send({ error: "Unauthorized" });
      }

      const expectedSignature = crypto
        .createHmac("sha512", secret)
        .update(rawBody)
        .digest("hex");

      const signatureStr = (
        Array.isArray(signature) ? signature[0] : signature
      ) as string;
      const signatureBuffer = Buffer.from(signatureStr);
      const expectedBuffer = Buffer.from(expectedSignature);

      if (
        signatureBuffer.length !== expectedBuffer.length ||
        !crypto.timingSafeEqual(signatureBuffer, expectedBuffer)
      ) {
        request.log.warn("[Webhook] Invalid HMAC signature");
        return reply.status(401).send({ error: "Invalid signature" });
      }

      // Remita usually sends an array of payment notifications
      const notifications = request.body as Record<string, any>[];

      if (!Array.isArray(notifications)) {
        return reply.status(400).send({ error: "Invalid payload format" });
      }

      for (const notification of notifications) {
        const { rrr, orderId } = notification;

        if (!rrr || !orderId) continue;

        // Idempotency Check
        const existingEvent = await prisma.webhookEvent.findUnique({
          where: { eventId: rrr },
        });

        if (existingEvent) {
          request.log.info(
            `[Webhook] Skipping already processed Remita event RRR: ${rrr}`,
          );
          continue;
        }

        // Verify the transaction with Remita to prevent spoofing
        let isSuccessful = false;
        try {
          isSuccessful = await RemitaService.verifyTransaction(rrr);
        } catch (remitaErr: unknown) {
          void reportExternalServiceIssue({
            service: "remita",
            rawError: remitaErr,
            endpoint: "POST /api/public/webhooks/remita",
          }).catch(() => {});
          return reply.status(503).send({
            error: "Remita transaction verification is temporarily unavailable",
          });
        }

        if (!isSuccessful) {
          void reportExternalServiceIssue({
            service: "remita",
            reason: "AUTH_OR_CONFIG_ERROR",
            diagnosticMessage: `Signed Remita webhook received for RRR ${rrr}, but RemitaService.verifyTransaction returned false (disabled or unverified).`,
            endpoint: "POST /api/public/webhooks/remita",
          }).catch(() => {});
          return reply.status(503).send({
            error: "Remita payment verification is currently unavailable",
          });
        }

        if (isSuccessful) {
          // Find the pending payment
          const payment = await prisma.payment.findUnique({
            where: { rrr },
          });

          if (payment && payment.status !== "PAID") {
            await prisma.$transaction(async (tx) => {
              const updatedPayment = await tx.payment.update({
                where: { id: payment.id },
                data: {
                  status: "PAID",
                  amountPaid: payment.amount,
                  paidDate: new Date(),
                  transactionId: orderId,
                },
              });

              await tx.paymentTransaction.create({
                data: {
                  paymentId: payment.id,
                  amount: payment.amount - (payment.amountPaid || 0),
                  status: "COMPLETED",
                  note: "Automated Remita Webhook Settlement",
                  receiptId: orderId,
                },
              });

              await tx.webhookEvent.create({
                data: {
                  source: "REMITA",
                  eventId: rrr,
                  payload: notification,
                  status: "PROCESSED",
                },
              });
            });
            request.log.info(
              `[Webhook] Payment ${payment.id} marked as PAID via Remita (RRR: ${rrr})`,
            );
          } else {
            // Record event even if payment is not found or already paid
            await prisma.webhookEvent.create({
              data: {
                source: "REMITA",
                eventId: rrr,
                payload: notification,
                status: "PROCESSED",
              },
            });
          }
        }
      }

      return reply.send({
        success: true,
        message: "Webhooks processed successfully",
      });
    } catch (error: unknown) {
      request.log.error({ err: error }, "[Webhook Error]");
      return reply.status(500).send({ error: "Webhook processing failed" });
    }
  });

  // Receive Paystack Payment Webhooks
  server.post("/paystack", { schema: {} }, async (request, reply) => {
    try {
      const signature = request.headers["x-paystack-signature"];
      const secret = process.env.PAYSTACK_SECRET_KEY || process.env.WEBHOOK_SECRET;

      if (!signature || !secret) {
        request.log.warn("[Paystack Webhook] Missing signature or secret key");
        return reply.status(401).send({ error: "Unauthorized" });
      }

      const rawBody = request.rawBody ?? JSON.stringify(request.body);
      const expectedSignature = crypto
        .createHmac("sha512", secret)
        .update(rawBody)
        .digest("hex");

      const signatureStr = (
        Array.isArray(signature) ? signature[0] : signature
      ) as string;
      const signatureBuffer = Buffer.from(signatureStr);
      const expectedBuffer = Buffer.from(expectedSignature);

      if (
        signatureBuffer.length !== expectedBuffer.length ||
        !crypto.timingSafeEqual(signatureBuffer, expectedBuffer)
      ) {
        request.log.warn("[Paystack Webhook] Invalid HMAC signature");
        return reply.status(401).send({ error: "Invalid signature" });
      }

      const body = request.body as Record<string, any>;
      const event = body?.event;
      const data = body?.data;

      if (event === "charge.success" && data) {
        const reference = data.reference;
        const channel = data.channel || "card";

        if (!reference || typeof reference !== "string") {
          return reply.status(400).send({ error: "Missing transaction reference" });
        }

        // Security: Verify transaction status, currency, and positive kobo amount
        if (data.status !== "success") {
          request.log.warn(
            { reference, status: data.status },
            "[Paystack Webhook] Ignoring non-success charge status",
          );
          return reply.status(400).send({ error: "Payment status is not success" });
        }

        if (
          data.currency &&
          String(data.currency).toUpperCase() !== "NGN"
        ) {
          request.log.warn(
            { reference, currency: data.currency },
            "[Paystack Webhook] Rejecting unsupported currency",
          );
          return reply.status(400).send({ error: "Unsupported currency" });
        }

        const amountKobo = Number(data.amount);
        if (!Number.isFinite(amountKobo) || amountKobo <= 0) {
          request.log.warn(
            { reference, amount: data.amount },
            "[Paystack Webhook] Invalid charge amount",
          );
          return reply.status(400).send({ error: "Invalid payment amount" });
        }

        // Idempotency Check
        const existingEvent = await prisma.webhookEvent.findUnique({
          where: { eventId: `paystack_${reference}` },
        });

        if (existingEvent) {
          request.log.info(
            `[Paystack Webhook] Duplicate event ignored for ref: ${reference}`,
          );
          return reply.send({
            success: true,
            message: "Duplicate event acknowledged",
          });
        }

        // Locate pending payment strictly by verified gateway reference (never internal UUID)
        const payment = await prisma.payment.findFirst({
          where: {
            OR: [
              { transactionId: reference },
              { rrr: reference },
            ],
          },
        });

        if (payment && payment.status !== "PAID") {
          // Security: Verify settled kobo amount covers the remaining invoice balance
          const remainingNaira = Math.max(
            0,
            payment.amount - (payment.amountPaid || 0),
          );
          const expectedKobo = Math.round(remainingNaira * 100);
          if (amountKobo < expectedKobo) {
            request.log.warn(
              {
                paymentId: payment.id,
                reference,
                amountKobo,
                expectedKobo,
              },
              "[Paystack Webhook] Underpayment detected — refusing to mark invoice PAID",
            );
            return reply.status(400).send({
              error: "Payment amount does not match invoice balance",
            });
          }

          await prisma.$transaction(async (tx) => {
            const claim = await tx.payment.updateMany({
              where: { id: payment.id, status: { not: "PAID" } },
              data: {
                status: "PAID",
                amountPaid: payment.amount,
                paidDate: new Date(),
                transactionId: reference,
              },
            });

            if (claim.count > 0) {
              await tx.paymentTransaction.create({
                data: {
                  paymentId: payment.id,
                  amount: remainingNaira,
                  status: "COMPLETED",
                  note: `Automated Paystack Settlement (${channel})`,
                  receiptId: reference,
                },
              });
            }

            await tx.webhookEvent.create({
              data: {
                source: "PAYSTACK",
                eventId: `paystack_${reference}`,
                payload: {
                  event,
                  reference,
                  status: data.status,
                  currency: data.currency || "NGN",
                  amountKobo,
                  channel,
                },
                status: "PROCESSED",
              },
            });
          });

          request.log.info(
            `[Paystack Webhook] Payment ${payment.id} marked as PAID (Ref: ${reference})`,
          );
        } else {
          // Log minimal non-PII event metadata for idempotency
          await prisma.webhookEvent.create({
            data: {
              source: "PAYSTACK",
              eventId: `paystack_${reference}`,
              payload: {
                event,
                reference,
                status: data.status,
                currency: data.currency || "NGN",
                amountKobo,
                channel,
              },
              status: "PROCESSED",
            },
          });
        }
      }

      return reply.send({
        success: true,
        message: "Paystack webhook processed successfully",
      });
    } catch (error: unknown) {
      request.log.error({ err: error }, "[Paystack Webhook Error]");
      return reply.status(500).send({ error: "Webhook processing failed" });
    }
  });
}
