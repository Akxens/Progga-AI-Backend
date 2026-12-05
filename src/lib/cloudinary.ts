import crypto from "node:crypto";
import { env } from "../config/env";
import { logger } from "./logger";

export function isCloudinaryEnabled(): boolean {
  return Boolean(env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET);
}

function signParams(params: Record<string, string>, apiSecret: string): string {
  const payload = Object.keys(params)
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join("&");
  return crypto.createHash("sha1").update(`${payload}${apiSecret}`).digest("hex");
}

/**
 * Uploads an image buffer to Cloudinary using signed REST upload.
 */
export async function uploadImageToCloudinary(
  buffer: Buffer,
  mime: string,
  opts: { folder: string; publicId: string },
): Promise<{ url: string; publicId: string }> {
  const cloudName = env.CLOUDINARY_CLOUD_NAME;
  const apiKey = env.CLOUDINARY_API_KEY;
  const apiSecret = env.CLOUDINARY_API_SECRET;
  if (!cloudName || !apiKey || !apiSecret) {
    throw new Error("Cloudinary is not configured");
  }

  const timestamp = String(Math.floor(Date.now() / 1000));
  const signedFields: Record<string, string> = {
    folder: opts.folder,
    invalidate: "true",
    overwrite: "true",
    public_id: opts.publicId,
    timestamp,
  };
  const signature = signParams(signedFields, apiSecret);

  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(buffer)], { type: mime }), `${opts.publicId}.jpg`);
  form.append("api_key", apiKey);
  form.append("timestamp", timestamp);
  form.append("signature", signature);
  form.append("folder", opts.folder);
  form.append("public_id", opts.publicId);
  form.append("overwrite", "true");
  form.append("invalidate", "true");

  const res = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/image/upload`, {
    method: "POST",
    body: form,
  });

  const data = (await res.json()) as { secure_url?: string; public_id?: string; error?: { message?: string } };
  if (!res.ok || !data.secure_url) {
    const msg = data?.error?.message || `Cloudinary upload failed (${res.status})`;
    logger.error({ status: res.status, msg }, "Cloudinary upload failed");
    throw new Error(msg);
  }

  return { url: data.secure_url, publicId: data.public_id || opts.publicId };
}

/**
 * Best-effort deletion of an image from Cloudinary.
 */
export async function deleteImageFromCloudinary(publicId: string): Promise<void> {
  const cloudName = env.CLOUDINARY_CLOUD_NAME;
  const apiKey = env.CLOUDINARY_API_KEY;
  const apiSecret = env.CLOUDINARY_API_SECRET;
  if (!cloudName || !apiKey || !apiSecret) return;

  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = signParams({ invalidate: "true", public_id: publicId, timestamp }, apiSecret);

  const form = new FormData();
  form.append("public_id", publicId);
  form.append("api_key", apiKey);
  form.append("timestamp", timestamp);
  form.append("signature", signature);
  form.append("invalidate", "true");

  try {
    const res = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/image/destroy`, {
      method: "POST",
      body: form,
    });
    if (!res.ok) {
      logger.warn({ status: res.status, publicId }, "Cloudinary delete returned non-OK status");
    }
  } catch (err) {
    logger.warn({ err: (err as Error).message, publicId }, "Cloudinary delete failed");
  }
}
