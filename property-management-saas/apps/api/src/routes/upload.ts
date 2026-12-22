import { FastifyInstance } from "fastify";
import crypto from "node:crypto";
import path from "path";
import { supabaseAdmin } from "../lib/supabase";
import { Type, Static } from "@sinclair/typebox";
import { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import { authenticate } from "../lib/middleware";
import { costGuard } from "../lib/cost-guard";
import { prisma } from "../lib/database";
import { extractUploadsObjectPath } from "../lib/url-security";

const SignedDownloadQuery = Type.Object({
  url: Type.String({ minLength: 1, maxLength: 2048 }),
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
      const { fileName, contentType } = request.body;
      const targetBucket = "uploads"; // Security: Hardcode bucket to prevent arbitrary bucket creation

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

      if (error) {
        request.log.error({ err: error }, "Supabase Presigned URL Error");
        return reply
          .status(500)
          .send({ error: "Failed to generate upload URL" });
      }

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

      if (error) {
        request.log.error(
          { err: error },
          "Supabase Public Presigned URL Error",
        );
        return reply
          .status(500)
          .send({ error: "Failed to generate upload URL" });
      }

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
        request.log.error(
          { err: error, objectPath },
          "Failed to create signed download URL",
        );
        return reply
          .status(404)
          .send({ error: "Document could not be retrieved" });
      }

      return reply.send({
        signedUrl: data.signedUrl,
        expiresIn: SIGNED_DOWNLOAD_TTL_SECONDS,
        path: objectPath,
      });
    },
  );
}
