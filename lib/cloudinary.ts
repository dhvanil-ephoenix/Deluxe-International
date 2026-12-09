import "server-only";

import { v2 as cloudinary, type UploadApiResponse } from "cloudinary";

const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB

export const PRODUCT_IMAGE_MAX_BYTES = MAX_IMAGE_BYTES;
export const PRODUCT_IMAGE_MIME_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;

function getCloudinaryConfig() {
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
  const apiKey = process.env.CLOUDINARY_API_KEY;
  const apiSecret = process.env.CLOUDINARY_API_SECRET;

  if (!cloudName || !apiKey || !apiSecret) {
    throw new Error("Missing required Cloudinary server environment variables (CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET).");
  }

  return { cloudName, apiKey, apiSecret };
}

function getCloudinaryClient() {
  const { cloudName, apiKey, apiSecret } = getCloudinaryConfig();
  cloudinary.config({
    cloud_name: cloudName,
    api_key: apiKey,
    api_secret: apiSecret,
    secure: true,
  });
  return cloudinary;
}

export function hasSupportedImageSignature(buffer: Buffer, mimeType: string): boolean {
  if (mimeType === "image/jpeg") {
    return buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (mimeType === "image/png") {
    return buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  }
  if (mimeType === "image/webp") {
    return buffer.length >= 12 && buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP";
  }
  return false;
}

export async function uploadProductImage(
  buffer: Buffer,
  mimeType: string,
  folder: string = "deluxe-inventory/products"
): Promise<Pick<UploadApiResponse, "secure_url" | "public_id">> {
  if (!PRODUCT_IMAGE_MIME_TYPES.includes(mimeType as (typeof PRODUCT_IMAGE_MIME_TYPES)[number])) {
    throw new Error(`Unsupported image mime type: ${mimeType}`);
  }

  if (buffer.byteLength > MAX_IMAGE_BYTES) {
    throw new Error("Product image exceeds the 5 MB maximum size limit.");
  }

  const client = getCloudinaryClient();

  return new Promise((resolve, reject) => {
    const uploadStream = client.uploader.upload_stream(
      {
        folder,
        resource_type: "image",
        use_filename: false,
        unique_filename: true,
      },
      (error, result) => {
        if (error || !result?.secure_url || !result.public_id) {
          reject(new Error(error?.message || "Cloudinary image upload failed."));
          return;
        }
        resolve({
          secure_url: result.secure_url,
          public_id: result.public_id,
        });
      }
    );
    uploadStream.end(buffer);
  });
}

export async function uploadProductImageFile(
  file: Blob,
  folder: string = "deluxe-inventory/products"
): Promise<Pick<UploadApiResponse, "secure_url" | "public_id">> {
  if (!PRODUCT_IMAGE_MIME_TYPES.includes(file.type as (typeof PRODUCT_IMAGE_MIME_TYPES)[number])) {
    throw new Error("Unsupported image format. Please select a JPEG, PNG, or WebP image.");
  }

  if (file.size > MAX_IMAGE_BYTES) {
    throw new Error("Product image exceeds the 5 MB maximum size limit.");
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  if (!hasSupportedImageSignature(buffer, file.type)) {
    throw new Error("The uploaded file content does not match its image format.");
  }

  return uploadProductImage(buffer, file.type, folder);
}

export async function deleteProductImage(publicId: string): Promise<void> {
  const trimmed = publicId.trim();
  if (!trimmed) return;

  const client = getCloudinaryClient();
  const result = await client.uploader.destroy(trimmed, {
    resource_type: "image",
    invalidate: true,
  });

  if (result.result !== "ok" && result.result !== "not found") {
    throw new Error(`Cloudinary image deletion failed: ${result.result}`);
  }
}
