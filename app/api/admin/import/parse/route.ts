import { NextRequest, NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { requireAdmin } from "@/lib/auth";
import { uploadProductImage } from "@/lib/cloudinary";
import type { ImageData } from "@/lib/validation";
import {
  embeddedImageMimeType,
  prepareWorkbookForImport,
} from "@/lib/excel-import-images";

export const dynamic = "force-dynamic";

const MAX_IMPORT_ROWS = 5000;
const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024; // 5MB
const MAX_PARALLEL_IMAGE_UPLOADS = 8;

const KNOWN_ALIASES: Record<string, string> = {
  // 1. Product Name
  name: "productName",
  "product name": "productName",
  product: "productName",
  title: "productName",
  description: "productName",
  item: "productName",

  // 2. Product Image (Optional)
  image: "productImageUrl",
  "image url": "productImageUrl",
  "product image": "productImageUrl",
  "primary product image": "productImageUrl",
  "primary image": "productImageUrl",
  image_url: "productImageUrl",
  photo: "productImageUrl",
  picture: "productImageUrl",

  // 3. Variant Image (Optional)
  "variant image": "variantImageUrl",
  "variant image url": "variantImageUrl",
  variant_image: "variantImageUrl",
  variant_image_url: "variantImageUrl",

  // 4. Finish
  finish: "finish",
  color: "finish",
  coating: "finish",

  // 5. Size
  size: "size",
  dimension: "size",
  spec: "size",

  // 6. Total Units
  totalunits: "totalUnits",
  "total units": "totalUnits",
  units: "totalUnits",
  quantity: "totalUnits",
  qty: "totalUnits",
  stock: "totalUnits",

  // 7. Net Weight
  netweight: "netWeight",
  "net weight": "netWeight",
  "net wt / unit (kg)": "netWeight",
  "net wt / unit": "netWeight",
  "net wt (kg)": "netWeight",
  "net wt": "netWeight",
  "net weight per unit (kg)": "netWeight",
  "net weight (kg)": "netWeight",
  net_kg: "netWeight",

  // 8. Gross Weight
  grossweight: "grossWeight",
  "gross weight": "grossWeight",
  "gross wt / unit (kg)": "grossWeight",
  "gross wt / unit": "grossWeight",
  "gross wt (kg)": "grossWeight",
  "gross wt": "grossWeight",
  "gross weight per unit (kg)": "grossWeight",
  "gross weight (kg)": "grossWeight",
  gross_kg: "grossWeight",
};

function suggestedDestination(column: string) {
  const norm = column.toLowerCase().replace(/[^a-z0-9]/g, "");
  const fullNorm = column.toLowerCase().trim();
  const match =
    KNOWN_ALIASES[fullNorm] ||
    KNOWN_ALIASES[norm] ||
    Object.keys(KNOWN_ALIASES).find((alias) => norm.includes(alias.replace(/[^a-z0-9]/g, "")));
  return match ? KNOWN_ALIASES[match] || match : undefined;
}

export async function POST(request: NextRequest) {
  try {
    await requireAdmin(request);

    const formData = await request.formData();
    const file = formData.get("file") as File | null;

    if (!file) {
      return NextResponse.json({ error: "No file was uploaded." }, { status: 400 });
    }

    const analysisStartedAt = performance.now();

    if (file.size > MAX_FILE_SIZE_BYTES) {
      return NextResponse.json(
        { error: "File exceeds the maximum allowed size of 5MB." },
        { status: 400 }
      );
    }

    const fileName = file.name.toLowerCase();
    const isExcel = fileName.endsWith(".xlsx") || fileName.endsWith(".xls");
    const isCsv = fileName.endsWith(".csv");

    if (!isExcel && !isCsv) {
      return NextResponse.json(
        { error: "Unsupported file format. Please upload a .xlsx, .xls, or .csv file." },
        { status: 400 }
      );
    }

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    let embeddedImagePlacements: Awaited<ReturnType<typeof prepareWorkbookForImport>>["placements"] = [];
    let workbookBuffer = buffer;
    let imagePipelineTimings = {
      zipLoadMs: 0,
      relationshipParsingMs: 0,
      drawingParsingMs: 0,
      imageExtractionMs: 0,
      sanitizeMs: 0,
      zipGenerateMs: 0,
    };
    if (isExcel) {
      try {
        const preparedWorkbook = await prepareWorkbookForImport(buffer);
        embeddedImagePlacements = preparedWorkbook.placements;
        workbookBuffer = Buffer.from(preparedWorkbook.workbookBuffer);
        imagePipelineTimings = preparedWorkbook.timings;
      } catch (imagePackageError) {
        const detail = imagePackageError instanceof Error ? imagePackageError.message : "Unknown embedded image extraction error.";
        console.error("Embedded image extraction failed:", imagePackageError);
        return NextResponse.json(
          { error: `Embedded image extraction failed. No images were imported: ${detail}` },
          { status: 400 }
        );
      }
    }

    const workbookLoadStartedAt = performance.now();
    const workbook = new ExcelJS.Workbook();
    if (isCsv) {
      const { Readable } = await import("stream");
      const stream = Readable.from(buffer);
      await workbook.csv.read(stream);
    } else {
      await workbook.xlsx.load(workbookBuffer as any);
    }
    const workbookLoadMs = performance.now() - workbookLoadStartedAt;

    const worksheet = workbook.worksheets[0];
    if (!worksheet || worksheet.rowCount < 2) {
      return NextResponse.json(
        { error: "Spreadsheet is empty or does not contain header and data rows." },
        { status: 400 }
      );
    }

    // Extract headers from first non-empty row
    let headerRowIdx = 1;
    let headers: string[] = [];
    for (let r = 1; r <= 5; r++) {
      const row = worksheet.getRow(r);
      const cells: string[] = [];
      row.eachCell({ includeEmpty: false }, (cell) => {
        cells.push(String(cell.value || "").trim());
      });
      if (cells.length >= 2) {
        headerRowIdx = r;
        headers = cells;
        break;
      }
    }

    if (headers.length === 0) {
      return NextResponse.json(
        { error: "Could not identify header columns in the uploaded file." },
        { status: 400 }
      );
    }

    const imageColumnIndices = new Set(
      headers
        .map((header, index) => ({ destination: suggestedDestination(header), index }))
        .filter(({ destination }) => destination === "productImageUrl" || destination === "variantImageUrl")
        .map(({ index }) => index + 1)
    );
    const embeddedImageUrls = new Map<string, ImageData>();
    const imageWarnings: string[] = [];
    const uploadedMedia = new Map<string, ImageData>();
    const imageUploadStartedAt = performance.now();
    const uploadErrors = new Map<string, string>();
    const relevantPlacements = embeddedImagePlacements.filter(
      (entry) => entry.worksheetPath === "xl/worksheets/sheet1.xml" && imageColumnIndices.has(entry.column + 1)
    );
    const uniqueMedia = new Map<string, (typeof relevantPlacements)[number]>();
    for (const placement of relevantPlacements) {
      if (!uniqueMedia.has(placement.mediaPath)) uniqueMedia.set(placement.mediaPath, placement);
    }

    const uploadQueue = Array.from(uniqueMedia.entries());
    let nextUploadIndex = 0;
    const uploadWorker = async () => {
      while (nextUploadIndex < uploadQueue.length) {
        const currentIndex = nextUploadIndex++;
        const [mediaPath, placement] = uploadQueue[currentIndex];
        try {
          const mimeType = embeddedImageMimeType(placement.extension);
          if (!mimeType) {
            uploadErrors.set(mediaPath, "unsupported image format");
            continue;
          }
          const uploaded = await uploadProductImage(placement.buffer, mimeType, "deluxe-inventory/imports");
          uploadedMedia.set(mediaPath, { secure_url: uploaded.secure_url, public_id: uploaded.public_id });
        } catch (imageError) {
          const detail = imageError instanceof Error ? imageError.message : "unknown upload error";
          uploadErrors.set(mediaPath, detail);
          console.warn(`Embedded image upload failed for ${mediaPath}:`, imageError);
        }
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(MAX_PARALLEL_IMAGE_UPLOADS, uploadQueue.length) }, () => uploadWorker())
    );

    for (const placement of relevantPlacements) {
      const cellKey = `${placement.row + 1}:${placement.column + 1}`;
      const image = uploadedMedia.get(placement.mediaPath);
      if (image) {
        if (!embeddedImageUrls.has(cellKey)) embeddedImageUrls.set(cellKey, image);
      } else {
        const detail = uploadErrors.get(placement.mediaPath) || "image was not uploaded";
        imageWarnings.push(`Image at row ${placement.row + 1}, column ${placement.column + 1} could not be uploaded: ${detail}.`);
      }
    }
    const imageUploadMs = performance.now() - imageUploadStartedAt;

    // Extract data rows
    const rowParsingStartedAt = performance.now();
    const rawRows: Record<string, unknown>[] = [];
    for (let r = headerRowIdx + 1; r <= worksheet.rowCount; r++) {
      const row = worksheet.getRow(r);
      const rowData: Record<string, unknown> = {};
      let hasData = false;

      headers.forEach((colName, idx) => {
        const cell = row.getCell(idx + 1);
        let val: unknown = cell.value;
        if (val && typeof val === "object") {
          if ("text" in val) {
            val = (val as { text: unknown }).text;
          } else if ("result" in val) {
            val = (val as { result: unknown }).result;
          }
        }
        const embeddedImage = embeddedImageUrls.get(`${r}:${idx + 1}`);
        const cellValue = val === null || val === undefined || String(val).trim() === "" ? embeddedImage ?? "" : val;
        rowData[colName] = cellValue;
        if (cellValue !== null && cellValue !== undefined && String(cellValue).trim() !== "") {
          hasData = true;
        }
      });

      if (hasData) {
        rawRows.push({ ...rowData, __rowNum: r });
      }

      if (rawRows.length > MAX_IMPORT_ROWS) {
        return NextResponse.json(
          {
            error: `File contains more than the maximum allowed limit of ${MAX_IMPORT_ROWS} rows. Please split the file.`,
          },
          { status: 400 }
        );
      }
    }

    if (rawRows.length === 0) {
      return NextResponse.json(
        { error: "No valid data rows found in the uploaded spreadsheet." },
        { status: 400 }
      );
    }

    const worksheetRowParsingMs = performance.now() - rowParsingStartedAt;

    // Compute suggested mappings based on normalized aliases
    const suggestedMappings: Record<string, string> = {};
    headers.forEach((col) => {
      const destination = suggestedDestination(col);
      if (destination) suggestedMappings[col] = destination;
    });

    return NextResponse.json({
      columns: headers,
      suggestedMappings,
      sampleRows: rawRows.slice(0, 5),
      totalRows: rawRows.length,
      rawRows,
      imageWarnings,
      analysisTimings: {
        totalMs: performance.now() - analysisStartedAt,
        workbookLoadMs,
        worksheetRowParsingMs,
        drawingParsingMs: imagePipelineTimings.drawingParsingMs,
        relationshipParsingMs: imagePipelineTimings.relationshipParsingMs,
        imageExtractionMs: imagePipelineTimings.imageExtractionMs,
        imageUploadMs,
        zipLoadMs: imagePipelineTimings.zipLoadMs,
        sanitizeMs: imagePipelineTimings.sanitizeMs,
        zipGenerateMs: imagePipelineTimings.zipGenerateMs,
      },
      analysisSummary: {
        dataRows: rawRows.length,
        embeddedPlacements: embeddedImagePlacements.length,
        mappedImages: embeddedImageUrls.size,
      },
    });
  } catch (error) {
    console.error("Failed to parse uploaded spreadsheet:", error);
    const msg = error instanceof Error ? error.message : "Failed to parse file.";
    const status = msg.includes("Authentication") ? 401 : 400;
    return NextResponse.json({ error: msg }, { status });
  }
}
