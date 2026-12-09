import JSZip from "jszip";
import { posix } from "path";

export type EmbeddedImagePlacement = {
  worksheetPath: string;
  row: number;
  column: number;
  mediaPath: string;
  extension: string;
  buffer: Buffer;
};

export type EmbeddedImageExtractionTimings = {
  zipLoadMs: number;
  relationshipParsingMs: number;
  drawingParsingMs: number;
  imageExtractionMs: number;
  sanitizeMs: number;
  zipGenerateMs: number;
};

type Relationship = { id: string; type: string; target: string };

function xmlAttribute(attributes: string, name: string) {
  const match = attributes.match(new RegExp(`${name}=["']([^"']+)["']`));
  return match?.[1] || "";
}

function resolveTarget(sourcePart: string, target: string) {
  const trimmedTarget = target.trim();
  if (trimmedTarget.startsWith("/")) {
    return posix.normalize(trimmedTarget.replace(/^\/+/, ""));
  }

  const sourceDirectory = sourcePart.slice(0, sourcePart.lastIndexOf("/"));
  const normalized = posix.normalize(`${sourceDirectory}/${trimmedTarget}`);
  return normalized.replace(/^\/+/, "");
}

function parseRelationships(xml: string): Relationship[] {
  return Array.from(xml.matchAll(/<Relationship\b([^>]+?)\/?\s*>/g)).map((match) => ({
    id: xmlAttribute(match[1], "Id"),
    type: xmlAttribute(match[1], "Type"),
    target: xmlAttribute(match[1], "Target"),
  }));
}

function removeDrawingRelationships(xml: string) {
  return xml.replace(/<Relationship\b[^>]*(?:\/>|>[\s\S]*?<\/Relationship>)/g, (full) => {
    const attributes = full.match(/^<Relationship\b([^>]*)>/)?.[1] || full;
    return xmlAttribute(attributes, "Type").endsWith("/drawing") ? "" : full;
  });
}

function drawingPartFromRelationshipPath(path: string) {
  return path.replace("/_rels/", "/").replace(/\.rels$/, "");
}

function mimeTypeForExtension(extension: string) {
  const normalized = extension.toLowerCase();
  if (normalized === "jpg" || normalized === "jpeg") return "image/jpeg";
  if (normalized === "png") return "image/png";
  if (normalized === "webp") return "image/webp";
  return null;
}

/**
 * ExcelJS 4.4 can fail while reconciling malformed or unsupported drawing
 * relationships before callers can read worksheet values. Extract images
 * from the XLSX package independently, then load a copy without drawing
 * nodes so spreadsheet parsing remains reliable.
 */
async function stripDrawingParts(zip: JSZip) {
  const worksheetFiles = Object.keys(zip.files).filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/.test(name));

  for (const worksheetPath of worksheetFiles) {
    const worksheetFile = zip.file(worksheetPath);
    if (!worksheetFile) continue;
    const xml = await worksheetFile.async("string");
    const cleanedXml = xml
      .replace(/<(?:[A-Za-z_][\w.-]*:)?drawing\b[^>]*\/\s*>/g, "")
      .replace(/<(?:[A-Za-z_][\w.-]*:)?drawing\b[^>]*>[\s\S]*?<\/(?:[A-Za-z_][\w.-]*:)?drawing>/g, "");
    zip.file(worksheetPath, cleanedXml);

    const relsPath = worksheetPath.replace("worksheets/", "worksheets/_rels/") + ".rels";
    const relsFile = zip.file(relsPath);
    if (relsFile) {
      const relsXml = await relsFile.async("string");
      zip.file(relsPath, removeDrawingRelationships(relsXml));
    }
  }

  // ExcelJS can still discover drawing parts through malformed relationship
  // metadata even after the worksheet node is removed. The image binaries in
  // xl/media are intentionally preserved; only drawing XML is removed from
  // this parser-only copy because image placement was extracted above.
  for (const path of Object.keys(zip.files)) {
    if (/^xl\/drawings(?:\/|$)/.test(path)) zip.remove(path);
  }
}

export async function loadWorkbookBufferWithoutDrawings(buffer: Buffer) {
  const zip = await JSZip.loadAsync(buffer);
  await stripDrawingParts(zip);
  return zip.generateAsync({ type: "nodebuffer" });
}

async function extractEmbeddedImagePlacementsFromZip(
  zip: JSZip,
  timings?: Pick<EmbeddedImageExtractionTimings, "relationshipParsingMs" | "drawingParsingMs" | "imageExtractionMs">
): Promise<EmbeddedImagePlacement[]> {
  const placements: EmbeddedImagePlacement[] = [];
  const imageBuffers = new Map<string, Buffer>();
  let discoveredDrawings = 0;
  let discoveredAnchors = 0;
  let resolvedMediaPaths = 0;

  const worksheetRelsFiles = Object.keys(zip.files).filter((name) => /^xl\/worksheets\/_rels\/sheet\d+\.xml\.rels$/.test(name));
  for (const worksheetRelsPath of worksheetRelsFiles) {
    const worksheetRelsFile = zip.file(worksheetRelsPath);
    if (!worksheetRelsFile) continue;
    const relationshipStart = performance.now();
    const worksheetRels = parseRelationships(await worksheetRelsFile.async("string"));
    if (timings) timings.relationshipParsingMs += performance.now() - relationshipStart;

    for (const drawingRelationship of worksheetRels.filter((relationship) => relationship.type.endsWith("/drawing"))) {
      discoveredDrawings += 1;
      const drawingPath = resolveTarget(worksheetRelsPath.replace("/_rels/", "/").replace(/\.rels$/, ""), drawingRelationship.target);
      const drawingFile = zip.file(drawingPath);
      const drawingRelsPath = `${drawingPath.slice(0, drawingPath.lastIndexOf("/"))}/_rels/${drawingPath.slice(drawingPath.lastIndexOf("/") + 1)}.rels`;
      const drawingRelsFile = zip.file(drawingRelsPath);
      if (!drawingFile || !drawingRelsFile) {
        throw new Error(`Embedded drawing could not be resolved: ${drawingPath}`);
      }

      const relationshipStart = performance.now();
      const drawingRelationships = parseRelationships(await drawingRelsFile.async("string"));
      if (timings) timings.relationshipParsingMs += performance.now() - relationshipStart;
      const imageByRelationshipId = new Map<string, string>();
      for (const relationship of drawingRelationships.filter((entry) => entry.type.endsWith("/image"))) {
        const mediaPath = resolveTarget(drawingPath, relationship.target);
        if (zip.file(mediaPath)) {
          imageByRelationshipId.set(relationship.id, mediaPath);
          resolvedMediaPaths += 1;
        }
      }

      const drawingStart = performance.now();
      const drawingXml = await drawingFile.async("string").catch(() => "");
      if (!drawingXml) throw new Error(`Embedded drawing XML could not be read: ${drawingPath}`);
      // Excel files produced by different applications do not always use the
      // same namespace prefix. Match the local element name while still
      // limiting extraction to cell-based anchors. Absolute anchors do not
      // identify a worksheet row/column and are intentionally skipped.
      const anchorMatches = drawingXml.match(/<(?:[A-Za-z_][\w.-]*:)?(?:twoCellAnchor|oneCellAnchor)\b[\s\S]*?<\/(?:[A-Za-z_][\w.-]*:)?(?:twoCellAnchor|oneCellAnchor)>/g) || [];
      if (timings) timings.drawingParsingMs += performance.now() - drawingStart;
      discoveredAnchors += anchorMatches.length;
      if (anchorMatches.length === 0) {
        throw new Error(`Embedded drawing contains no supported cell anchors: ${drawingPath}`);
      }
      for (const anchorXml of anchorMatches) {
        const rowMatch = anchorXml.match(/<(?:[A-Za-z_][\w.-]*:)?from>[\s\S]*?<(?:[A-Za-z_][\w.-]*:)?row>(\d+)<\/(?:[A-Za-z_][\w.-]*:)?row>/);
        const columnMatch = anchorXml.match(/<(?:[A-Za-z_][\w.-]*:)?from>[\s\S]*?<(?:[A-Za-z_][\w.-]*:)?col>(\d+)<\/(?:[A-Za-z_][\w.-]*:)?col>/);
        const embedMatch = anchorXml.match(/<(?:[A-Za-z_][\w.-]*:)?blip\b[^>]*(?:r:)?embed=["']([^"']+)["']/);
        if (!rowMatch || !columnMatch || !embedMatch) continue;

        const mediaPath = imageByRelationshipId.get(embedMatch[1]);
        if (!mediaPath) continue;
        const extension = mediaPath.split(".").pop()?.toLowerCase() || "";
        if (!mimeTypeForExtension(extension)) continue;
        const mediaFile = zip.file(mediaPath);
        if (!mediaFile) continue;
        const imageStart = performance.now();
        const imageBuffer = imageBuffers.get(mediaPath) || await mediaFile.async("nodebuffer");
        if (timings) timings.imageExtractionMs += performance.now() - imageStart;
        imageBuffers.set(mediaPath, imageBuffer);
        placements.push({
          worksheetPath: worksheetRelsPath.replace("/_rels/", "/").replace(/\.rels$/, ""),
          row: Number(rowMatch[1]),
          column: Number(columnMatch[1]),
          mediaPath,
          extension,
          buffer: imageBuffer,
        });
      }
    }
  }

  if (discoveredDrawings > 0 && (discoveredAnchors === 0 || resolvedMediaPaths === 0 || placements.length === 0)) {
    throw new Error(
      `Embedded image extraction failed: found ${discoveredDrawings} drawing(s), ${discoveredAnchors} anchor(s), ` +
      `${resolvedMediaPaths} media path(s), but extracted ${placements.length} image placement(s).`
    );
  }

  return placements;
}

export async function extractEmbeddedImagePlacements(buffer: Buffer): Promise<EmbeddedImagePlacement[]> {
  const zip = await JSZip.loadAsync(buffer);
  return extractEmbeddedImagePlacementsFromZip(zip);
}

export async function prepareWorkbookForImport(buffer: Buffer) {
  const timings: EmbeddedImageExtractionTimings = {
    zipLoadMs: 0,
    relationshipParsingMs: 0,
    drawingParsingMs: 0,
    imageExtractionMs: 0,
    sanitizeMs: 0,
    zipGenerateMs: 0,
  };
  const zipLoadStart = performance.now();
  const zip = await JSZip.loadAsync(buffer);
  timings.zipLoadMs = performance.now() - zipLoadStart;
  const placements = await extractEmbeddedImagePlacementsFromZip(zip, timings);
  const sanitizeStart = performance.now();
  await stripDrawingParts(zip);
  timings.sanitizeMs = performance.now() - sanitizeStart;
  const generateStart = performance.now();
  const workbookBuffer = await zip.generateAsync({ type: "nodebuffer" });
  timings.zipGenerateMs = performance.now() - generateStart;
  return { placements, workbookBuffer, timings };
}

export function embeddedImageMimeType(extension: string) {
  return mimeTypeForExtension(extension);
}
