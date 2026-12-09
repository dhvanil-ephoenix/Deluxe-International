"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import {
  Upload,
  Download,
  FileSpreadsheet,
  ArrowRight,
  ArrowLeft,
  CheckCircle2,
  AlertCircle,
  Layers,
  ChevronDown,
  ChevronRight,
  PackageCheck,
  Check,
  RotateCcw,
  CloudUpload,
  X,
  Info,
  ShieldCheck,
  Table2,
  FileCheck2,
} from "lucide-react";
import type { ImageData, ImportGroupPayload } from "@/lib/validation";
import FilterDropdown from "./FilterDropdown";

type WorkflowStep = "upload" | "map" | "preview" | "results";

const DESTINATION_FIELDS = [
  { key: "productName", label: "Product Name *", required: true },
  { key: "productImageUrl", label: "Product Image (Optional)", required: false },
  { key: "variantImageUrl", label: "Variant Image (Optional)", required: false },
  { key: "finish", label: "Finish *", required: true },
  { key: "size", label: "Size *", required: true },
  { key: "totalUnits", label: "Total Units *", required: true },
  { key: "netWeight", label: "Net Wt / Unit (kg) *", required: true },
  { key: "grossWeight", label: "Gross Wt / Unit (kg) *", required: true },
] as const;

const STEPS: { key: WorkflowStep; number: number; label: string; mobileLabel: string }[] = [
  { key: "upload", number: 1, label: "Upload File", mobileLabel: "Upload" },
  { key: "map", number: 2, label: "Map Fields", mobileLabel: "Map" },
  { key: "preview", number: 3, label: "Preview", mobileLabel: "Preview" },
  { key: "results", number: 4, label: "Import", mobileLabel: "Import" },
];

const STEP_ORDER: Record<WorkflowStep, number> = {
  upload: 1,
  map: 2,
  preview: 3,
  results: 4,
};

const MAX_FILE_SIZE = 5 * 1024 * 1024;
const ACCEPTED_EXTENSIONS = [".xlsx", ".xls", ".csv"];

const FEATURE_CARDS = [
  { title: "Bulk Import", description: "Add multiple products at once.", icon: Layers },
  { title: "Auto Variant Grouping", description: "Variants are grouped by product name.", icon: Table2 },
  { title: "Data Validation", description: "Check and highlight errors before execution.", icon: FileCheck2 },
  { title: "Fast & Secure", description: "Authorized import processing through existing APIs.", icon: ShieldCheck },
];

function readImportImage(value: unknown): { url: string; image?: ImageData } {
  if (value && typeof value === "object" && "secure_url" in value) {
    const candidate = value as { secure_url?: unknown; public_id?: unknown };
    const url = typeof candidate.secure_url === "string" ? candidate.secure_url.trim() : "";
    if (url) {
      return {
        url,
        image: {
          secure_url: url,
          public_id: typeof candidate.public_id === "string" && candidate.public_id ? candidate.public_id : "external",
        },
      };
    }
  }

  const url = typeof value === "string" ? value.trim() : "";
  return { url };
}

export function ImportView() {
  const [step, setStep] = useState<WorkflowStep>("upload");

  // Step 1: Upload state
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [analysisStatus, setAnalysisStatus] = useState("Preparing analysis...");
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [mappingError, setMappingError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Step 2: Mapping state
  const [columns, setColumns] = useState<string[]>([]);
  const [mappings, setMappings] = useState<Record<string, string>>({});
  const [sampleRows, setSampleRows] = useState<Record<string, unknown>[]>([]);
  const [rawRows, setRawRows] = useState<Record<string, unknown>[]>([]);
  const [imageWarnings, setImageWarnings] = useState<string[]>([]);
  const [analysisSummary, setAnalysisSummary] = useState<{ dataRows: number; embeddedPlacements: number; mappedImages: number } | null>(null);
  const [analysisTimings, setAnalysisTimings] = useState<Record<string, number> | null>(null);
  const [previewAnalysisMs, setPreviewAnalysisMs] = useState<number | null>(null);

  // Step 3: Preview state
  const [previewGroups, setPreviewGroups] = useState<ImportGroupPayload[]>([]);
  const [validationErrors, setValidationErrors] = useState<
    { row?: number; field?: string; message: string }[]
  >([]);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});

  // Step 4: Results state
  const [importing, setImporting] = useState(false);
  const [importSummary, setImportSummary] = useState<{
    groupsCreated: number;
    variantsCreated: number;
    rowsImported: number;
    duplicateConflicts: number;
    rejectedRows: number;
  } | null>(null);
  const [importErrors, setImportErrors] = useState<
    { groupKey?: string; message: string }[]
  >([]);

  // Step 1 Handler: Parse file
  async function handleFileUpload(selectedFile: File) {
    const extension = `.${selectedFile.name.split(".").pop()?.toLowerCase() || ""}`;
    if (!ACCEPTED_EXTENSIONS.includes(extension)) {
      setUploadError("Please choose an Excel or CSV file (.xlsx, .xls, or .csv).");
      return;
    }
    if (selectedFile.size > MAX_FILE_SIZE) {
      setUploadError("The selected file is larger than the 5MB limit.");
      return;
    }
    setFile(selectedFile);
    setUploadError(null);
    setAnalysisStatus("Analyzing workbook and embedded images...");
    setUploading(true);

    try {
      const formData = new FormData();
      formData.append("file", selectedFile);

      const res = await fetch("/api/admin/import/parse", {
        method: "POST",
        body: formData,
      });

      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || `Error ${res.status}: Failed to process spreadsheet.`);
      }

      const data = await res.json();
      setColumns(data.columns);
      setMappings(data.suggestedMappings || {});
      setSampleRows(data.sampleRows || []);
      setRawRows(data.rawRows || []);
      setImageWarnings(data.imageWarnings || []);
      setAnalysisSummary(data.analysisSummary || null);
      setAnalysisTimings(data.analysisTimings || null);
      setAnalysisStatus("Analysis complete.");
      setStep("map");
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Upload and parse failed.");
    } finally {
      setUploading(false);
    }
  }

  function resetUpload() {
    setFile(null);
    setColumns([]);
    setMappings({});
    setSampleRows([]);
    setRawRows([]);
    setImageWarnings([]);
    setAnalysisSummary(null);
    setAnalysisTimings(null);
    setPreviewAnalysisMs(null);
    setAnalysisStatus("Preparing analysis...");
    setPreviewGroups([]);
    setValidationErrors([]);
    setUploadError(null);
    setMappingError(null);
    setStep("upload");
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  // Step 2 Handler: Validate mapping and build grouped preview
  function handleProceedToPreview() {
    const previewStartedAt = performance.now();
    setMappingError(null);
    // Check all required destination fields are mapped
    const destinationUsed = new Set<string>();
    const missingFields: string[] = [];

    DESTINATION_FIELDS.filter((f) => f.required).forEach((req) => {
      const isMapped = Object.values(mappings).includes(req.key);
      if (!isMapped) missingFields.push(req.label);
    });

    if (missingFields.length > 0) {
      setMappingError(`Please map all mandatory columns: ${missingFields.join(", ")}`);
      return;
    }

    // Check duplicate destinations
    const duplicates: string[] = [];
    Object.values(mappings).forEach((dest) => {
      if (!dest || dest === "ignore") return;
      if (destinationUsed.has(dest)) duplicates.push(dest);
      destinationUsed.add(dest);
    });

    if (duplicates.length > 0) {
      setMappingError(`Cannot map multiple columns to the same destination: ${duplicates.join(", ")}`);
      return;
    }

    // Build grouped product array and run validations
    const groupMap = new Map<string, ImportGroupPayload>();
    const errors: { row?: number; field?: string; message: string }[] = [];

    // Invert mapping for quick row lookup: destinationKey -> sourceColumn
    const fieldToCol: Record<string, string> = {};
    Object.entries(mappings).forEach(([srcCol, destField]) => {
      if (destField && destField !== "ignore") {
        fieldToCol[destField] = srcCol;
      }
    });

    rawRows.forEach((row, idx) => {
      const rowNum = Number(row.__rowNum) || idx + 2;
      const productName = String(row[fieldToCol.productName] || "").trim();
      const finish = String(row[fieldToCol.finish] || "").trim();
      const size = String(row[fieldToCol.size] || "").trim();
      const totalUnits = Number(row[fieldToCol.totalUnits] || 0);
      const netWeight = Number(row[fieldToCol.netWeight] || 0);
      const grossWeight = Number(row[fieldToCol.grossWeight] || 0);
      const productImage = readImportImage(fieldToCol.productImageUrl ? row[fieldToCol.productImageUrl] : "");
      const variantImage = readImportImage(fieldToCol.variantImageUrl ? row[fieldToCol.variantImageUrl] : "");
      const productImageUrl = productImage.url;
      const variantImageUrl = variantImage.url;

      if (!productName) {
        errors.push({ row: rowNum, field: "Product Name", message: "Product name is required." });
      }
      if (!finish) {
        errors.push({ row: rowNum, field: "Finish", message: "Variant finish is required." });
      }
      if (!size) {
        errors.push({ row: rowNum, field: "Size", message: "Variant size is required." });
      }
      if (isNaN(totalUnits) || totalUnits < 0) {
        errors.push({ row: rowNum, field: "Total Units", message: "Total units must be a non-negative number." });
      }
      if (isNaN(netWeight) || netWeight < 0) {
        errors.push({ row: rowNum, field: "Net Wt / Unit", message: "Net weight must be ≥ 0." });
      }
      if (isNaN(grossWeight) || grossWeight < 0) {
        errors.push({ row: rowNum, field: "Gross Wt / Unit", message: "Gross weight must be ≥ 0." });
      }
      if (grossWeight < netWeight) {
        errors.push({ row: rowNum, field: "Weights", message: "Gross weight cannot be less than net weight." });
      }
      for (const [field, value] of [["Product Image", productImageUrl], ["Variant Image", variantImageUrl]] as const) {
        if (value) {
          try {
            const parsed = new URL(value);
            if (!/^https?:$/.test(parsed.protocol)) throw new Error("unsupported protocol");
          } catch {
            errors.push({ row: rowNum, field, message: `${field} must be a valid HTTP or HTTPS URL.` });
          }
        }
      }

      if (productName) {
        const groupKey = productName.toLowerCase();
        const existing = groupMap.get(groupKey) || {
          groupKey: productName,
          name: productName,
          imageUrl: productImageUrl || undefined,
          image: productImage.image,
          variants: [],
        };

        // Keep the parent image at group level; each variant keeps its own image URL.
        if (!existing.imageUrl && productImageUrl) {
          existing.imageUrl = productImageUrl;
          existing.image = productImage.image;
        }

        // Check duplicate finish + size in same product group
        const isDuplicateCombo = existing.variants.some(
          (v) => v.finish.toLowerCase() === finish.toLowerCase() && v.size.toLowerCase() === size.toLowerCase()
        );

        if (isDuplicateCombo) {
          errors.push({
            row: rowNum,
            field: "Variant",
            message: `Duplicate combination "${finish}" and "${size}" in product "${productName}".`,
          });
        } else {
          existing.variants.push({
            finish,
            size,
            totalUnits,
            netWeightPerUnit: netWeight,
            grossWeightPerUnit: grossWeight,
            imageUrl: variantImageUrl || undefined,
            image: variantImage.image,
          });
        }

        groupMap.set(groupKey, existing);
      }
    });

    setPreviewGroups(Array.from(groupMap.values()));
    setValidationErrors(errors);
    setPreviewAnalysisMs(performance.now() - previewStartedAt);
    setStep("preview");
  }

  // Step 3 Handler: Execute import
  async function handleConfirmImport() {
    if (previewGroups.length === 0 || importing) return;
    setImporting(true);

    try {
      const res = await fetch("/api/admin/import/execute", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ groups: previewGroups }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Batch import failed.");
      }

      setImportSummary(data.summary);
      setImportErrors(data.errors || []);
      setStep("results");
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Import failed to complete.");
    } finally {
      setImporting(false);
    }
  }

  return (
    <div className="space-y-4 sm:space-y-6 w-full max-w-full min-w-0">
      {/* Page Title */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 sm:gap-4">
        <div>
          <div className="flex items-center gap-2 mb-2">
            <Link href="/admin/products" className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted hover:text-primary transition">
              <ArrowLeft className="h-3.5 w-3.5" /> Back to Products
            </Link>
          </div>
          <h1 className="text-xl sm:text-2xl md:text-3xl font-extrabold text-primary tracking-tight">
            Import Products
          </h1>
          <p className="text-xs sm:text-sm text-muted mt-1">
            Upload an Excel file to import products and variants in bulk.
          </p>
        </div>
      </div>

      {/* Workflow Stepper Indicator */}
      <div className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-4 shadow-sm w-full overflow-hidden">
        {/* Mobile View: Vertical Stepper */}
        <div className="flex flex-col sm:hidden py-1">
          {STEPS.map((s, index) => {
            const currentStepNum = STEP_ORDER[step];
            const isCompleted = s.number < currentStepNum || (step === "results" && s.number === 4);
            const isActive = step === s.key;
            const isUpcoming = s.number > currentStepNum;
            const isLast = index === STEPS.length - 1;

            return (
              <div key={`mobile-step-${s.key}`} className="flex flex-col">
                <div className="flex items-center gap-3">
                  <span
                    className={`flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold shrink-0 transition-colors ${
                      isActive
                        ? "bg-blue-50 text-[#3478F6] ring-2 ring-[#3478F6]/30 font-extrabold"
                        : isCompleted
                        ? "bg-emerald-50 text-emerald-600 font-bold"
                        : "bg-slate-100 text-slate-500 font-medium"
                    }`}
                  >
                    {isCompleted && s.number < 4 ? <Check className="h-3.5 w-3.5 stroke-[2.5]" /> : s.number}
                  </span>
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`text-xs ${
                        isActive
                          ? "font-bold text-[#3478F6]"
                          : isCompleted
                          ? "font-semibold text-slate-800"
                          : "font-medium text-slate-400"
                      }`}
                    >
                      {s.label}
                    </span>
                    {isActive && (
                      <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-bold text-[#3478F6] border border-blue-100 shrink-0">
                        Active
                      </span>
                    )}
                  </div>
                </div>

                {/* Vertical connecting line between steps */}
                {!isLast && (
                  <div className="ml-3.5 my-1.5 h-5 w-0.5 bg-slate-200" />
                )}
              </div>
            );
          })}
        </div>

        {/* Desktop & Tablet View: Existing Horizontal Stepper */}
        <div className="hidden sm:flex items-center max-w-3xl mx-auto text-xs font-semibold gap-2 py-0.5">
          {STEPS.map((s, index) => {
            const currentStepNum = STEP_ORDER[step];
            const completed = s.number < currentStepNum;
            const active = s.key === step;
            return (
              <div key={s.key} className="flex items-center gap-2 flex-1 last:flex-none">
                <div className={`flex items-center gap-2 shrink-0 ${active ? "text-accent" : completed ? "text-primary" : "text-muted"}`}>
                  <span className={`flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold shrink-0 ${active ? "bg-blue-50 text-accent ring-2 ring-accent/20" : completed ? "bg-emerald-50 text-emerald-600" : "bg-surface-muted text-muted"}`}>
                    {completed ? <Check className="h-3.5 w-3.5" /> : s.number}
                  </span>
                  <span className="hidden md:inline whitespace-nowrap">{s.label}</span>
                </div>
                {index < STEPS.length - 1 && <div className={`h-0.5 flex-1 min-w-4 ${completed ? "bg-emerald-200" : "bg-border"}`} />}
              </div>
            );
          })}
        </div>
      </div>

      {/* STEP 1: Upload File */}
      {step === "upload" && (
        <div className="space-y-4">
          <div className="grid lg:grid-cols-[minmax(0,1.35fr)_minmax(280px,0.85fr)] gap-4">
            <div
              onDragOver={(event) => { event.preventDefault(); setDragActive(true); }}
              onDragLeave={() => setDragActive(false)}
              onDrop={(event) => { event.preventDefault(); setDragActive(false); const dropped = event.dataTransfer.files?.[0]; if (dropped) handleFileUpload(dropped); }}
              className={`rounded-card border-2 border-dashed bg-surface p-5 sm:p-8 text-center shadow-card transition ${dragActive ? "border-accent bg-blue-50/40" : "border-border"}`}
            >
              <div className="max-w-xl mx-auto flex flex-col items-center">
                <div className="flex h-14 w-14 items-center justify-center rounded-full bg-blue-50 text-accent mb-4 shrink-0">
                  {uploading ? <Upload className="h-7 w-7 animate-pulse" /> : <CloudUpload className="h-7 w-7" />}
                </div>
                <h2 className="text-base sm:text-lg font-bold text-primary">Drag & drop your Excel file here</h2>
                <p className="text-xs sm:text-sm text-muted mt-1">Or click to browse from your device</p>
                <p className="text-[11px] text-muted mt-3">Supported: .xlsx, .xls and .csv · Max 5MB · Max 5,000 rows</p>

                {uploadError && (
                  <div className="mt-4 p-3 rounded-control bg-red-50 border border-red-200 text-xs text-red-700 flex items-center gap-2 text-left w-full">
                    <AlertCircle className="h-4 w-4 shrink-0 text-red-500" /> <span>{uploadError}</span>
                  </div>
                )}

                {file && !uploading && (
                  <div className="mt-4 flex items-center justify-between gap-3 w-full rounded-control border border-border bg-surface-muted p-3 text-left">
                    <div className="flex items-center gap-2 min-w-0"><FileSpreadsheet className="h-5 w-5 text-accent shrink-0" /><div className="min-w-0"><p className="text-xs font-semibold text-primary truncate">{file.name}</p><p className="text-[11px] text-muted">{(file.size / 1024 / 1024).toFixed(2)} MB</p></div></div>
                    <button type="button" onClick={resetUpload} className="p-1.5 rounded-control text-muted hover:bg-white hover:text-primary transition" aria-label="Remove selected file"><X className="h-4 w-4" /></button>
                  </div>
                )}

                <label className="mt-5 inline-flex items-center justify-center gap-2 w-full sm:w-auto px-5 py-2.5 rounded-control bg-accent text-white text-xs font-semibold cursor-pointer hover:bg-primary-hover shadow-sm transition text-center">
                  <FileSpreadsheet className="h-4 w-4" />
                  <span>{uploading ? analysisStatus : file ? "Replace File" : "Choose File"}</span>
                  <input ref={fileInputRef} type="file" accept=".xlsx,.xls,.csv" disabled={uploading} onChange={(event) => { const selected = event.target.files?.[0]; if (selected) handleFileUpload(selected); }} className="sr-only" />
                </label>
              </div>
            </div>

            <div className="rounded-card border border-border bg-surface p-5 sm:p-6 shadow-card flex flex-col">
              <div className="flex items-start justify-between gap-3"><div><p className="text-sm font-bold text-primary">Download Template</p><p className="text-xs text-muted mt-1">Start with the supported import format.</p></div><Download className="h-5 w-5 text-accent shrink-0" /></div>
              <div className="mt-5 rounded-control bg-surface-muted border border-border p-3"><p className="text-xs font-semibold text-primary truncate">deluxe_product_import_template.xlsx</p><p className="text-[11px] text-muted mt-1">Ready-to-use Excel template</p></div>
              <a href="/api/admin/import/template" download="deluxe_product_import_template.xlsx" className="mt-4 inline-flex items-center justify-center gap-2 w-full px-4 py-2.5 rounded-control border border-primary text-primary text-xs font-semibold hover:bg-primary hover:text-white transition"><Download className="h-4 w-4" /> Download Template</a>
              <p className="text-[11px] text-muted mt-4 leading-relaxed">Includes parent product information, multiple variants, required columns, sample data and formatting guidance.</p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
            {FEATURE_CARDS.map(({ title, description, icon: Icon }) => <div key={title} className="rounded-card border border-border bg-surface p-4 shadow-card"><Icon className="h-5 w-5 text-accent" /><p className="text-xs font-bold text-primary mt-3">{title}</p><p className="text-[11px] text-muted mt-1 leading-relaxed">{description}</p></div>)}
          </div>

          <div className="rounded-card border border-blue-100 bg-blue-50/60 p-4 sm:p-5"><div className="flex items-start gap-3"><Info className="h-5 w-5 text-accent shrink-0 mt-0.5" /><div><p className="text-sm font-bold text-primary">Important Notes</p><ul className="mt-2 space-y-1 text-xs text-muted list-disc list-inside"><li>Use the provided template without changing required column headers.</li><li>Each spreadsheet row is interpreted as one variant and rows are grouped by product name.</li><li>Duplicate product groups follow the existing import execution rules and are reported in the results.</li></ul></div></div></div>
        </div>
      )}

      {/* STEP 2: Map Columns */}
      {step === "map" && (
        <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden w-full">
          <div className="p-4 sm:p-5 border-b border-slate-100 bg-slate-50/50 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 sm:gap-4">
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-bold text-[#142B4A] truncate">
                Map Spreadsheet Columns
              </h2>
              <p className="text-xs text-slate-500 truncate">
                Match each column from "{file?.name}" to the catalog schema.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setStep("upload")}
              className="text-xs font-semibold text-slate-500 hover:text-slate-800 self-start sm:self-auto shrink-0 transition"
            >
              Upload Different File
            </button>
          </div>

          <div className="p-4 sm:p-6 space-y-4">
            {mappingError && (
              <div className="rounded-control border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0 text-amber-600" />
                <span>{mappingError}</span>
              </div>
            )}
            {imageWarnings.length > 0 && (
              <div className="rounded-control border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 space-y-1">
                <div className="flex items-center gap-2 font-semibold">
                  <AlertCircle className="h-4 w-4 shrink-0 text-amber-600" />
                  <span>Some embedded images could not be processed:</span>
                </div>
                {imageWarnings.map((warning, index) => <p key={index} className="pl-6">{warning}</p>)}
              </div>
            )}
            {analysisSummary && (
              <div className="rounded-control border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">
                Analysis complete: {analysisSummary.dataRows} data rows, {analysisSummary.embeddedPlacements} embedded placements, and {analysisSummary.mappedImages} mapped images.
                {analysisTimings && <span className="block mt-1">Server analysis: {(analysisTimings.totalMs / 1000).toFixed(2)}s.</span>}
              </div>
            )}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4">
              {columns.map((col) => {
                const currentDest = mappings[col] || "";
                const sampleVal = sampleRows[0]?.[col];

                return (
                  <div
                    key={col}
                    className="p-3.5 rounded-lg border border-slate-200 bg-white space-y-2 min-w-0"
                  >
                    <div className="flex items-center justify-between text-xs gap-2 min-w-0">
                      <span className="font-bold text-slate-700 truncate min-w-0 flex-1" title={col}>
                        {col}
                      </span>
                      <span className="text-[11px] text-slate-400 font-mono truncate max-w-[120px] sm:max-w-[150px] shrink-0">
                        e.g. "{String(sampleVal ?? "—")}"
                      </span>
                    </div>

                    <FilterDropdown
                      value={currentDest}
                      onChange={(value) => setMappings({ ...mappings, [col]: value })}
                      options={DESTINATION_FIELDS.map((dest) => ({ value: dest.key, label: dest.label }))}
                      allLabel="-- Ignore Column --"
                      ariaLabel={`Map ${col}`}
                      triggerClassName="bg-slate-50"
                    />
                  </div>
                );
              })}
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-3 pt-4 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setStep("upload")}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2.5 sm:py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-lg transition border border-slate-200 sm:border-transparent"
              >
                <ArrowLeft className="h-3.5 w-3.5 shrink-0" />
                <span>Back</span>
              </button>

              <button
                type="button"
                onClick={handleProceedToPreview}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-5 py-2.5 sm:py-2 text-xs font-semibold text-white bg-[#3478F6] hover:bg-[#2563eb] rounded-lg shadow-sm transition active:scale-95"
              >
                <span>Preview & Validate</span>
                <ArrowRight className="h-3.5 w-3.5 shrink-0" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* STEP 3: Preview & Validate */}
      {step === "preview" && (
        <div className="space-y-4 w-full">
          {/* Summary Banner */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3">
            <div className="rounded-xl border border-slate-200 bg-white p-3 sm:p-4 shadow-sm min-w-0">
              <span className="text-[11px] sm:text-xs text-slate-500 font-medium truncate block">Product Groups</span>
              <p className="text-lg sm:text-xl font-black text-[#142B4A] mt-1 tabular-nums truncate">{previewGroups.length}</p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3 sm:p-4 shadow-sm min-w-0">
              <span className="text-[11px] sm:text-xs text-slate-500 font-medium truncate block">Total Variants</span>
              <p className="text-lg sm:text-xl font-black text-[#3478F6] mt-1 tabular-nums truncate">
                {previewGroups.reduce((sum, g) => sum + g.variants.length, 0)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3 sm:p-4 shadow-sm min-w-0">
              <span className="text-[11px] sm:text-xs text-slate-500 font-medium truncate block">Valid Rows</span>
              <p className="text-lg sm:text-xl font-black text-emerald-600 mt-1 tabular-nums truncate">
                {rawRows.length - validationErrors.length}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3 sm:p-4 shadow-sm min-w-0">
              <span className="text-[11px] sm:text-xs text-slate-500 font-medium truncate block">Validation Errors</span>
              <p className={`text-lg sm:text-xl font-black mt-1 tabular-nums truncate ${validationErrors.length > 0 ? "text-red-600" : "text-slate-400"}`}>
                {validationErrors.length}
              </p>
            </div>
          </div>

          {/* Validation Errors Box */}
          {validationErrors.length > 0 && (
            <div className="rounded-xl border border-red-200 bg-red-50/70 p-3.5 sm:p-4 space-y-2">
              <div className="flex items-center gap-2 text-xs font-bold text-red-800">
                <AlertCircle className="h-4 w-4 shrink-0 text-red-500" />
                <span>Found {validationErrors.length} validation issues in uploaded data</span>
              </div>
              <ul className="text-xs text-red-700 list-disc list-inside max-h-36 overflow-y-auto space-y-1 break-words">
                {validationErrors.slice(0, 10).map((err, i) => (
                  <li key={i}>
                    {err.row && <span className="font-semibold">Row {err.row}: </span>}
                    {err.message}
                  </li>
                ))}
                {validationErrors.length > 10 && (
                  <li>...and {validationErrors.length - 10} more errors.</li>
                )}
              </ul>
            </div>
          )}

          {/* Primary Import Action */}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/50 p-3.5 sm:p-4">
            <div className="min-w-0">
              <p className="text-xs sm:text-sm font-bold text-[#142B4A]">Ready to import catalog</p>
              <p className="text-[11px] sm:text-xs text-slate-500 mt-0.5">
                Start importing the validated product groups and variants.
              </p>
            </div>
            <button
              type="button"
              disabled={importing || previewGroups.length === 0}
              onClick={handleConfirmImport}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-2.5 sm:py-2.5 text-xs font-semibold text-white bg-[#3478F6] hover:bg-[#2563eb] rounded-lg shadow-sm transition disabled:opacity-50 active:scale-95"
            >
              <PackageCheck className="h-4 w-4 shrink-0" />
              <span>{importing ? "Importing to Firestore..." : "Confirm & Import Catalog"}</span>
            </button>
          </div>

          {/* Grouped Products Preview */}
          <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden w-full">
            <div className="p-3.5 sm:p-4 border-b border-slate-100 bg-slate-50/50 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 sm:gap-4">
              <h2 className="text-xs sm:text-sm font-bold text-[#142B4A]">
                Grouped Products Ready for Import
              </h2>
              <span className="text-[11px] sm:text-xs text-slate-500">
                {previewAnalysisMs !== null ? `Grouped and validated in ${(previewAnalysisMs / 1000).toFixed(2)}s` : "Each group creates 1 document with embedded variants"}
              </span>
            </div>

            <div className="divide-y divide-slate-100 text-xs">
              {previewGroups.map((grp) => {
                const groupKey = grp.name;
                const isExpanded = expandedGroups[groupKey] ?? true;
                return (
                  <div key={groupKey} className="p-3.5 sm:p-4 space-y-2">
                    <div
                      onClick={() =>
                        setExpandedGroups({
                          ...expandedGroups,
                          [groupKey]: !isExpanded,
                        })
                      }
                      className="flex items-center justify-between cursor-pointer hover:bg-slate-50/50 p-1 rounded gap-2 min-w-0 select-none"
                    >
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        {isExpanded ? (
                          <ChevronDown className="h-4 w-4 text-slate-400 shrink-0" />
                        ) : (
                          <ChevronRight className="h-4 w-4 text-slate-400 shrink-0" />
                        )}
                        <span className="font-bold text-xs sm:text-sm text-[#142B4A] truncate">{grp.name}</span>
                        {(grp.image?.secure_url || grp.imageUrl) && (
                          <span className="px-1.5 sm:px-2 py-0.5 rounded text-[10px] font-medium bg-blue-50 text-blue-700 border border-blue-200 shrink-0">
                            Has Image
                          </span>
                        )}
                      </div>
                      <span className="text-slate-500 font-semibold text-xs shrink-0">
                        {grp.variants.length} variant{grp.variants.length > 1 ? "s" : ""}
                      </span>
                    </div>

                    {isExpanded && (
                      <div className="pl-2 sm:pl-6 overflow-x-auto">
                        <table className="w-full text-left text-[11px] text-slate-600 min-w-[460px]">
                          <thead>
                            <tr className="border-b border-slate-100 font-bold text-slate-400 uppercase">
                              <th className="py-1.5 px-1">Finish</th>
                              <th className="py-1.5 px-1">Variant Image</th>
                              <th className="py-1.5 px-1">Size</th>
                              <th className="py-1.5 px-1 text-right">Units</th>
                              <th className="py-1.5 px-1 text-right">Net Wt (kg)</th>
                              <th className="py-1.5 px-1 text-right">Gross Wt (kg)</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-50">
                            {grp.variants.map((v, vIdx) => (
                              <tr key={vIdx}>
                                <td className="py-1.5 px-1 font-medium text-slate-800">{v.finish}</td>
                                <td className="py-1.5 px-1">{(v.image?.secure_url || v.imageUrl) ? <span className="text-accent" title={v.image?.secure_url || v.imageUrl}>Provided</span> : <span className="text-muted">—</span>}</td>
                                <td className="py-1.5 px-1">{v.size}</td>
                                <td className="py-1.5 px-1 text-right tabular-nums">{v.totalUnits}</td>
                                <td className="py-1.5 px-1 text-right tabular-nums">{v.netWeightPerUnit}</td>
                                <td className="py-1.5 px-1 text-right tabular-nums">{v.grossWeightPerUnit}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Actions Bar */}
            <div className="flex flex-col sm:flex-row sm:items-center gap-3 p-3.5 sm:p-4 border-t border-slate-100 bg-slate-50/50">
              <button
                type="button"
                onClick={() => setStep("map")}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2.5 sm:py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-lg transition border border-slate-200 sm:border-transparent"
              >
                <ArrowLeft className="h-3.5 w-3.5 shrink-0" />
                <span>Adjust Mappings</span>
              </button>

            </div>
          </div>
        </div>
      )}

      {/* STEP 4: Results */}
      {step === "results" && importSummary && (
        <div className="rounded-xl border border-slate-200 bg-white p-5 sm:p-8 text-center shadow-sm space-y-5 sm:space-y-6 w-full">
          <div className="max-w-md mx-auto space-y-2 sm:space-y-3">
            <div className="flex h-12 w-12 sm:h-14 sm:w-14 items-center justify-center rounded-full bg-emerald-50 text-emerald-600 mx-auto shrink-0">
              <CheckCircle2 className="h-7 w-7 sm:h-8 sm:w-8" />
            </div>
            <h2 className="text-base sm:text-lg font-bold text-[#142B4A]">
              Batch Import Completed
            </h2>
            <p className="text-xs text-slate-500">
              All validated product groups and variants have been persisted to Firestore.
            </p>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3 max-w-2xl mx-auto text-left">
            <div className="p-3 sm:p-3.5 rounded-lg border border-slate-200 bg-slate-50/50 min-w-0">
              <span className="text-[10px] sm:text-[11px] text-slate-500 font-medium truncate block">Groups Created</span>
              <p className="text-lg sm:text-xl font-black text-[#142B4A] mt-0.5 tabular-nums truncate">{importSummary.groupsCreated}</p>
            </div>
            <div className="p-3 sm:p-3.5 rounded-lg border border-slate-200 bg-slate-50/50 min-w-0">
              <span className="text-[10px] sm:text-[11px] text-slate-500 font-medium truncate block">Variants Created</span>
              <p className="text-lg sm:text-xl font-black text-[#3478F6] mt-0.5 tabular-nums truncate">{importSummary.variantsCreated}</p>
            </div>
            <div className="p-3 sm:p-3.5 rounded-lg border border-slate-200 bg-slate-50/50 min-w-0">
              <span className="text-[10px] sm:text-[11px] text-slate-500 font-medium truncate block">Duplicate Conflicts</span>
              <p className="text-lg sm:text-xl font-black text-amber-600 mt-0.5 tabular-nums truncate">{importSummary.duplicateConflicts}</p>
            </div>
            <div className="p-3 sm:p-3.5 rounded-lg border border-slate-200 bg-slate-50/50 min-w-0">
              <span className="text-[10px] sm:text-[11px] text-slate-500 font-medium truncate block">Rows Imported</span>
              <p className="text-lg sm:text-xl font-black text-emerald-600 mt-0.5 tabular-nums truncate">{importSummary.rowsImported}</p>
            </div>
          </div>

          {importErrors.length > 0 && (
            <div className="max-w-2xl mx-auto text-left rounded-lg bg-amber-50 border border-amber-200 p-3.5 sm:p-4 space-y-1 text-xs text-amber-800 break-words">
              <span className="font-bold">Skipped Items & Duplicate Conflicts:</span>
              <ul className="list-disc list-inside space-y-0.5">
                {importErrors.map((err, i) => (
                  <li key={i}>{err.message}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-2.5 sm:gap-3 pt-2 sm:pt-4">
            <Link
              href="/admin/products"
              className="w-full sm:w-auto text-center px-5 py-2.5 sm:py-2 text-xs font-semibold text-white bg-[#142B4A] hover:bg-[#0f2139] rounded-lg shadow-sm transition active:scale-95"
            >
              Go to Products Catalog
            </Link>
            <button
              type="button"
              onClick={() => {
                setFile(null);
                setStep("upload");
              }}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2.5 sm:py-2 text-xs font-semibold text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition"
            >
              <RotateCcw className="h-3.5 w-3.5 shrink-0" />
              <span>Import Another File</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
