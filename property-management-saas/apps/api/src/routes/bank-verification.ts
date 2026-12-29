import { FastifyInstance } from "fastify";
import { prisma } from "../lib/database";
import {
  authenticate,
  verifyWorkspaceAccess,
  requireManagement,
} from "../lib/middleware";
import { costGuard, reserveSpend, SpendCapExceededError } from "../lib/cost-guard";
import {
  classifyUpstreamFailure,
  markExternalServiceHealthy,
  reportExternalServiceIssue,
} from "../lib/external-service-alerts";
import { Type, Static } from "@sinclair/typebox";
import { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";

const ResolveParams = Type.Object({
  workspaceId: Type.String({ minLength: 1, maxLength: 100 }),
});

const ResolveBody = Type.Object({
  accountNumber: Type.String({
    minLength: 10,
    maxLength: 10,
    pattern: "^[0-9]{10}$",
    description: "10-digit Nigerian bank account number",
  }),
  bankCode: Type.String({
    minLength: 1,
    maxLength: 20,
    pattern: "^[0-9a-zA-Z_-]+$",
    description: "Bank code identifier",
  }),
});

export default async function bankVerificationRoutes(fastify: FastifyInstance) {
  const server = fastify.withTypeProvider<TypeBoxTypeProvider>();
  server.addHook("preHandler", authenticate);
  server.addHook("preHandler", verifyWorkspaceAccess);

  /**
   * Resolves a 10-digit account number via Paystack or verified workspace records.
   * Input: { accountNumber, bankCode }
   */
  server.post<{
    Params: Static<typeof ResolveParams>;
    Body: Static<typeof ResolveBody>;
  }>(
    "/resolve",
    {
      preHandler: [requireManagement, costGuard("bank.resolve")],
      schema: {
        params: ResolveParams,
        body: ResolveBody,
      },
    },
    async (request, reply) => {
      const { accountNumber, bankCode } = request.body;
      const paystackKey = process.env.PAYSTACK_SECRET_KEY;
      let upstreamServiceUnavailable = false;
      let invalidAccountFromProvider = false;

      if (paystackKey && !paystackKey.includes("mock")) {
        let canCallPaystack = false;
        try {
          await reserveSpend("paystack");
          canCallPaystack = true;
        } catch (err: unknown) {
          upstreamServiceUnavailable = true;
          if (err instanceof SpendCapExceededError) {
            request.log.warn(
              "[Paystack Resolve] Daily Paystack lookup cap reached; falling back to workspace records.",
            );
            void reportExternalServiceIssue({
              service: "paystack",
              reason: "OUT_OF_CREDIT",
              diagnosticMessage: err.message,
              fallbackUsed: true,
              endpoint: "POST /bank/resolve",
            }).catch(() => {});
          } else {
            request.log.warn(
              { err },
              "[Paystack Resolve] Spend check failed; falling back to workspace records.",
            );
          }
        }

        if (canCallPaystack) {
          try {
            const res = await fetch(
              `https://api.paystack.co/bank/resolve?account_number=${encodeURIComponent(accountNumber)}&bank_code=${encodeURIComponent(bankCode)}`,
              {
                headers: {
                  Authorization: `Bearer ${paystackKey}`,
                },
                signal: AbortSignal.timeout(10_000),
              },
            );

            if (res.ok) {
              markExternalServiceHealthy("paystack");
              const data = (await res.json()) as {
                status: boolean;
                data?: { account_name?: string; account_number?: string };
              };
              if (data.status && data.data?.account_name) {
                return reply.send({
                  accountName: data.data.account_name,
                  accountNumber: data.data.account_number || accountNumber,
                  verified: true,
                });
              }
              invalidAccountFromProvider = true;
            } else if (res.status === 422 || res.status === 400) {
              // Normal Paystack response for an invalid account number / bank code pair — not a service outage
              markExternalServiceHealthy("paystack");
              invalidAccountFromProvider = true;
            } else {
              upstreamServiceUnavailable = true;
              let upstreamMsg = `Paystack bank/resolve returned HTTP ${res.status}`;
              try {
                const errData = (await res.json()) as { message?: string };
                if (errData?.message) {
                  upstreamMsg = `Paystack HTTP ${res.status}: ${errData.message}`;
                }
              } catch {
                // Non-JSON response
              }
              void reportExternalServiceIssue({
                service: "paystack",
                upstreamStatus: res.status,
                reason: classifyUpstreamFailure(res.status, upstreamMsg),
                diagnosticMessage: upstreamMsg,
                fallbackUsed: true,
                endpoint: "POST /bank/resolve",
              }).catch(() => {});
            }
          } catch (err: unknown) {
            upstreamServiceUnavailable = true;
            request.log.error({ err }, "[Paystack Resolve Error]");
            void reportExternalServiceIssue({
              service: "paystack",
              reason: "SERVICE_DOWN",
              rawError: err,
              fallbackUsed: true,
              endpoint: "POST /bank/resolve",
            }).catch(() => {});
          }
        }
      }

      // Check if this exact bank + account number already exists in workspace records
      const existingMember = await prisma.workspaceMember.findFirst({
        where: {
          workspaceId: request.params.workspaceId,
          bankCode,
          accountNumber,
          accountName: { not: null },
        },
        select: { accountName: true },
      });

      if (existingMember?.accountName) {
        return reply.send({
          accountName: existingMember.accountName,
          verified: true,
          ...(upstreamServiceUnavailable
            ? {
                degradedNotice:
                  "Live bank verification is temporarily unavailable; matched from verified workspace records.",
              }
            : {}),
        });
      }

      if (upstreamServiceUnavailable) {
        return reply.send({
          accountName: "",
          verified: false,
          serviceUnavailable: true,
          message:
            "Automatic bank account verification is temporarily unavailable. Please enter the account name manually.",
        });
      }

      if (invalidAccountFromProvider) {
        return reply.send({
          accountName: "",
          verified: false,
          message:
            "Could not verify that account number with the selected bank. Please double-check the digits or enter the account name manually.",
        });
      }

      return reply.send({
        accountName: "",
        verified: false,
        message: "Account name could not be automatically resolved. Please enter account name manually.",
      });
    },
  );
}
