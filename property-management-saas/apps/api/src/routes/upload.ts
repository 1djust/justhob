import { FastifyInstance } from "fastify";
import path from "path";
import { supabaseAdmin } from "../lib/supabase";
import { Type, Static } from "@sinclair/typebox";
import { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import { authenticate } from "../lib/middleware";
import { costGuard } from "../lib/cost-guard";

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

      // Security: Validate both file extension AND content type to prevent content-type spoofing
      const allowedExts = [".jpg", ".jpeg", ".png", ".pdf"];
      const allowedContentTypes = [
        "image/jpeg",
        "image/png",
        "application/pdf",
      ];
      const isExtAllowed = allowedExts.some((ext) =>
        fileName.toLowerCase().endsWith(ext),
      );
      const isContentTypeAllowed = allowedContentTypes.includes(contentType);
      if (!isExtAllowed || !isContentTypeAllowed) {
        return reply
          .status(400)
          .send({ error: "Only images (JPEG, PNG) and PDFs are allowed" });
      }

      // Security: Strip dangerous path traversal characters
      const cleanFileName = path
        .basename(fileName)
        .replace(/[^a-zA-Z0-9._-]/g, "_");
      const filePath = `secure/${request.userId}/${Date.now()}-${cleanFileName}`;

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

      const allowedExts = [".jpg", ".jpeg", ".png", ".pdf"];
      const allowedContentTypes = [
        "image/jpeg",
        "image/png",
        "application/pdf",
      ];
      const isExtAllowed = allowedExts.some((ext) =>
        fileName.toLowerCase().endsWith(ext),
      );
      const isContentTypeAllowed = allowedContentTypes.includes(contentType);
      if (!isExtAllowed || !isContentTypeAllowed) {
        return reply
          .status(400)
          .send({ error: "Only images (JPEG, PNG) and PDFs are allowed" });
      }

      // Security: Strip dangerous path traversal characters
      const cleanFileName = path
        .basename(fileName)
        .replace(/[^a-zA-Z0-9._-]/g, "_");
      const filePath = `public/${request.userId}/${Date.now()}-${cleanFileName}`;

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
}
