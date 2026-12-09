import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth";
import {
  PRODUCT_IMAGE_MAX_BYTES,
  PRODUCT_IMAGE_MIME_TYPES,
  hasSupportedImageSignature,
  uploadProductImage,
} from "@/lib/cloudinary";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    // 1. Authorize admin
    await requireAdmin(request);

    // 2. Parse multipart form data
    const formData = await request.formData();
    const file = formData.get("file");

    if (!file || !(file instanceof Blob)) {
      return NextResponse.json({ error: "An image file is required." }, { status: 400 });
    }

    if (file.size > PRODUCT_IMAGE_MAX_BYTES) {
      return NextResponse.json(
        { error: `File exceeds maximum allowed size of 5 MB.` },
        { status: 400 }
      );
    }

    if (!PRODUCT_IMAGE_MIME_TYPES.includes(file.type as (typeof PRODUCT_IMAGE_MIME_TYPES)[number])) {
      return NextResponse.json(
        { error: "Unsupported image format. Please upload JPEG, PNG, or WebP." },
        { status: 400 }
      );
    }

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    // Verify binary magic numbers to prevent mime-type spoofing
    if (!hasSupportedImageSignature(buffer, file.type)) {
      return NextResponse.json({ error: "The uploaded file content does not match its image format." }, { status: 400 });
    }

    // Upload to Cloudinary securely server-side
    const result = await uploadProductImage(buffer, file.type, "deluxe-inventory/products");

    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    console.error("Cloudinary upload failed:", error);
    const msg = error instanceof Error ? error.message : "Failed to upload image.";
    const status = msg.includes("Authentication") || msg.includes("authorized") ? 401 : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
