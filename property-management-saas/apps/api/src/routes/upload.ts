import { FastifyInstance } from "fastify";
import crypto from "node:crypto";
import path from "path";
import { supabaseAdmin } from "../lib/supabase";
import { Type, Static } from "@sinclair/typebox";
import { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import { authenticate } from "../lib/middleware";
import { costGuard } from "../lib/cost-guard";
import {
  classifyUpstreamFailure,
  markExternalServiceHealthy,
  reportExternalServiceIssue,
} from "../lib/external-service-alerts";
import { prisma } from "../lib/database";
import { extractUploadsObjectPath } from "../lib/url-security";

const SignedDownloadQuery = Type.Object({
  url: Type.String({ minLength: 1, maxLength: 2048 }),
});

const StorageFailureReportBody = Type.Object({
  statusCode: Type.Optional(Type.Integer({ minimum: 0, maximum: 599 })),
  operation: Type.Union([Type.Literal("upload"), Type.Literal("download")]),
  reason: Type.Optional(Type.String({ maxLength: 500 })),
});

const SIGNED_DOWNLOAD_TTL_SECONDS = 300; // 5 minutes

const PresignedUrlBody = Type.Object({
  fileName: Type.String({
    minLength: 1,
    maxLength: 255,
    description: "File name with extension",
  }),
  contentType: Type.String({
    minLength: 1,
    maxLength: 100,
    description: "MIME content type",
  }),
  fileSize: Type.Optional(Type.Number()),
  bucket: Type.Optional(
    Type.String({ minLength: 1, maxLength: 50, default: "uploads" }),
  ),
});

export default async function uploadRoutes(fastify: FastifyInstance) {
  const server = fastify.withTypeProvider<TypeBoxTypeProvider>();

  // Ensure "uploads" bucket exists in Supabase storage
  const bucketName = "uploads";
  supabaseAdmin.storage
    .getBucket(bucketName)
    .then(({ error }) => {
      if (error) {
        if (
          error.message.includes("not found") ||
          error.message.includes("does not exist") ||
          (error as any).status === 404 ||
          (error as any).status === 400
        ) {
          fastify.log.info(
            `Supabase storage bucket '${bucketName}' not found. Creating it...`,
          );
          supabaseAdmin.storage
            .createBucket(bucketName, { public: false })
            .then(({ error: createError }) => {
              if (createError) {
                fastify.log.error(
                  { err: createError },
                  `Failed to create Supabase storage bucket '${bucketName}'`,
                );
              } else {
                fastify.log.info(
                  `Successfully created private Supabase storage bucket '${bucketName}'`,
                );
              }
            });
        } else {
          fastify.log.error(
            { err: error },
            `Error checking Supabase storage bucket '${bucketName}'`,
          );
        }
      } else {
        fastify.log.info(
          `Supabase storage bucket '${bucketName}' already exists`,
        );
      }
    })
    .catch((err) => {
      fastify.log.error(
        { err },
        "Unhandled error during Supabase storage bucket initialization",
      );
    });

  // Secure route for logged-in managers/admins
  server.post<{ Body: Static<typeof PresignedUrlBody> }>(
    "/presigned-url",
    {
      preHandler: [authenticate, costGuard("upload.presign")],
      schema: { body: PresignedUrlBody },
    },
    async (request, reply) => {
      const { fileName, contentType, fileSize } = request.body;
      const targetBucket = "uploads"; // Security: Hardcode bucket to prevent arbitrary bucket creation
      const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10MB

      if (fileSize !== undefined) {
        if (!Number.isFinite(fileSize) || fileSize <= 0 || fileSize > MAX_UPLOAD_BYTES) {
          return reply.status(400).send({
            error: "File size must be between 1 byte and 10 MB.",
          });
        }
      }

      // Security: Block double dangerous extensions (e.g., evil.html.jpg, shell.php.png)
      if (/\.(?:html?|php\d?|svg|exe|js|mjs|cjs|sh|bat|cmd|jsp|aspx?|cgi)\./i.test(fileName)) {
        return reply.status(400).send({
          error: "File name contains a disallowed double extension.",
        });
      }

      // Security: Enforce exact extension-to-MIME pairing to prevent spoofing
      const extToMime: Record<string, string> = {
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".png": "image/png",
        ".pdf": "application/pdf",
      };
      const lowerName = fileName.toLowerCase();
      const matchedExt = Object.keys(extToMime).find((ext) =>
        lowerName.endsWith(ext),
      );
      if (!matchedExt || extToMime[matchedExt] !== contentType) {
        return reply
          .status(400)
          .send({ error: "Only images (JPEG, PNG) and PDFs with matching content types are allowed" });
      }

      // Security: Strip dangerous path traversal characters and use unpredictable UUID prefix
      const cleanFileName = path
        .basename(fileName)
        .replace(/[^a-zA-Z0-9._-]/g, "_");
      const filePath = `secure/${request.userId}/${crypto.randomUUID()}-${cleanFileName}`;

      const { data, error } = await supabaseAdmin.storage
        .from(targetBucket)
        .createSignedUploadUrl(filePath);

      if (error || !data?.signedUrl) {
        request.log.error({ err: error }, "Supabase Presigned URL Error");
        const errStatus =
          typeof (error as { status?: unknown })?.status === "number"
            ? ((error as { status: number }).status)
            : typeof (error as { statusCode?: unknown })?.statusCode === "string"
              ? Number((error as { statusCode: string }).statusCode) || null
              : null;
        void reportExternalServiceIssue({
          service: "supabase_storage",
          upstreamStatus: errStatus,
          reason: classifyUpstreamFailure(errStatus, error?.message || "Presigned upload URL failed"),
          rawError: error,
          endpoint: "POST /api/uploads/presigned-url",
        }).catch(() => {});

        return reply.status(503).send({
          success: false,
          error: {
            message:
              "File upload storage is temporarily unavailable. Please try again shortly.",
            code: "STORAGE_UNAVAILABLE",
          },
        });
      }
      markExternalServiceHealthy("supabase_storage");

      const publicUrl = `${process.env.SUPABASE_URL}/storage/v1/object/public/${targetBucket}/${filePath}`;

      return reply.send({
        signedUrl: data.signedUrl,
        path: filePath,
        publicUrl,
        token: data.token,
      });
    },
  );

  // Authenticated route for public uploads (e.g. tenant profile pictures)
  server.post<{ Body: Static<typeof PresignedUrlBody> }>(
    "/public/presigned-url",
    {
      preHandler: [authenticate, costGuard("upload.presign")], // Security: Must be authenticated even for public assets
      schema: { body: PresignedUrlBody },
    },
    async (request, reply) => {
      const { fileName, contentType } = request.body;
      const targetBucket = "uploads"; // Security: Hardcode bucket

      const extToMime: Record<string, string> = {
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".png": "image/png",
        ".pdf": "application/pdf",
      };
      const lowerName = fileName.toLowerCase();
      const matchedExt = Object.keys(extToMime).find((ext) =>
        lowerName.endsWith(ext),
      );
      if (!matchedExt || extToMime[matchedExt] !== contentType) {
        return reply
          .status(400)
          .send({ error: "Only images (JPEG, PNG) and PDFs with matching content types are allowed" });
      }

      // Security: Strip dangerous path traversal characters and use unpredictable UUID prefix
      const cleanFileName = path
        .basename(fileName)
        .replace(/[^a-zA-Z0-9._-]/g, "_");
      const filePath = `public/${request.userId}/${crypto.randomUUID()}-${cleanFileName}`;

      const { data, error } = await supabaseAdmin.storage
        .from(targetBucket)
        .createSignedUploadUrl(filePath);

      if (error || !data?.signedUrl) {
        request.log.error(
          { err: error },
          "Supabase Public Presigned URL Error",
        );
        const errStatus =
          typeof (error as { status?: unknown })?.status === "number"
            ? ((error as { status: number }).status)
            : typeof (error as { statusCode?: unknown })?.statusCode === "string"
              ? Number((error as { statusCode: string }).statusCode) || null
              : null;
        void reportExternalServiceIssue({
          service: "supabase_storage",
          upstreamStatus: errStatus,
          reason: classifyUpstreamFailure(errStatus, error?.message || "Public presigned upload URL failed"),
          rawError: error,
          endpoint: "POST /api/uploads/public/presigned-url",
        }).catch(() => {});

        return reply.status(503).send({
          success: false,
          error: {
            message:
              "File upload storage is temporarily unavailable. Please try again shortly.",
            code: "STORAGE_UNAVAILABLE",
          },
        });
      }
      markExternalServiceHealthy("supabase_storage");

      const publicUrl = `${process.env.SUPABASE_URL}/storage/v1/object/public/${targetBucket}/${filePath}`;

      return reply.send({
        signedUrl: data.signedUrl,
        path: filePath,
        publicUrl,
        token: data.token,
      });
    },
  );

  // Authenticated short-lived signed download URL issuer for private uploads bucket
  server.get<{ Querystring: Static<typeof SignedDownloadQuery> }>(
    "/signed-url",
    {
      preHandler: [authenticate, costGuard("upload.presign")],
      schema: { querystring: SignedDownloadQuery },
    },
    async (request, reply) => {
      const objectPath = extractUploadsObjectPath(request.query.url);
      if (!objectPath) {
        return reply.status(403).send({ error: "Asset URL is not allowed" });
      }

      // Enforce ownership/workspace authorization for secure/<ownerUserId>/... objects
      if (objectPath.startsWith("secure/")) {
        const segments = objectPath.split("/");
        const ownerUserId = segments[1] || "";
        const isOwner = ownerUserId === request.userId;
        const isSuperAdmin = request.globalUserRole === "SUPER_ADMIN";

        if (!isOwner && !isSuperAdmin) {
          // Allow workspace managers/landlords who share a workspace with the asset owner
          const sharedWorkspace = await prisma.workspaceMember.findFirst({
            where: {
              userId: request.userId!,
              role: { in: ["PROPERTY_MANAGER", "LANDLORD"] },
              workspace: {
                members: {
                  some: { userId: ownerUserId },
                },
              },
            },
            select: { id: true },
          });

          if (!sharedWorkspace) {
            return reply
              .status(403)
              .send({ error: "Not authorized to access this document" });
          }
        }
      }

      const { data, error } = await supabaseAdmin.storage
        .from("uploads")
        .createSignedUrl(objectPath, SIGNED_DOWNLOAD_TTL_SECONDS);

      if (error || !data?.signedUrl) {
        const rawMsg = error?.message || "";
        const errStatus =
          typeof (error as { status?: unknown })?.status === "number"
            ? ((error as { status: number }).status)
            : typeof (error as { statusCode?: unknown })?.statusCode === "string"
              ? Number((error as { statusCode: string }).statusCode) || null
              : null;
        const isNotFound =
          errStatus === 404 ||
          /object not found|not found|does not exist/i.test(rawMsg);

        request.log.error(
          { err: error, objectPath },
          "Failed to create signed download URL",
        );

        if (isNotFound) {
          return reply
            .status(404)
            .send({ error: "Document could not be retrieved" });
        }

        void reportExternalServiceIssue({
          service: "supabase_storage",
          upstreamStatus: errStatus,
          reason: classifyUpstreamFailure(errStatus, rawMsg || "Signed download URL failed"),
          rawError: error,
          endpoint: "GET /api/uploads/signed-url",
        }).catch(() => {});

        return reply.status(503).send({
          success: false,
          error: {
            message:
              "Document storage is temporarily unavailable right now. Please try again shortly.",
            code: "STORAGE_UNAVAILABLE",
          },
        });
      }

      markExternalServiceHealthy("supabase_storage");
      return reply.send({
        signedUrl: data.signedUrl,
        expiresIn: SIGNED_DOWNLOAD_TTL_SECONDS,
        path: objectPath,
      });
    },
  );

  // Authenticated telemetry endpoint so browser/mobile direct PUT failures to Supabase Storage
  // (e.g. HTTP 402/413/507 storage quota full or 5xx outage) immediately alert the administrator.
  server.post<{ Body: Static<typeof StorageFailureReportBody> }>(
    "/report-failure",
    {
      preHandler: [authenticate, costGuard("upload.presign")],
      schema: { body: StorageFailureReportBody },
    },
    async (request, reply) => {
      const { statusCode, operation, reason } = request.body;
      const numericStatus = statusCode && statusCode > 0 ? statusCode : null;

      // Ignore client-side 400 validation mistakes unless quota/storage related
      const diag = `Direct client Supabase Storage ${operation} failed${numericStatus ? ` (HTTP ${numericStatus})` : ""}${reason ? `: ${reason}` : ""}`;
      if (
        numericStatus === 402 ||
        numericStatus === 413 ||
        numericStatus === 429 ||
        numericStatus === 507 ||
        (numericStatus !== null && numericStatus >= 500) ||
        numericStatus === null ||
        /quota|limit|exceeded|storage/i.test(reason || "")
      ) {
        const failureReason =
          numericStatus === 413 || numericStatus === 507
            ? "OUT_OF_CREDIT"
            : classifyUpstreamFailure(numericStatus, diag);
        await reportExternalServiceIssue({
          service: "supabase_storage",
          upstreamStatus: numericStatus,
          reason: failureReason,
          diagnosticMessage: diag,
          endpoint: `DIRECT_STORAGE_${operation.toUpperCase()}`,
        });
      }

      return reply.send({ success: true });
    },
  );
}
