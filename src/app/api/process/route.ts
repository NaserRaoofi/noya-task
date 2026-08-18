import { NextResponse } from "next/server";
import type { ProcessResult } from "@/types/domain";
import { CsvParseError } from "@/lib/csv/parseCsv";
import { processLeads } from "@/lib/process/processLeads";

/** Generous for a CSV with a few thousand rows (the real 205-row dataset is ~32KB) — a sensible prototype ceiling, not a tuned production limit. */
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

/** Matches the field name the (future) upload form will use — see CsvUploadForm.tsx. */
const FILE_FIELD_NAME = "file";

interface ApiErrorBody {
  error: string;
  code?: string;
}

/**
 * POST /api/process — accepts a multipart/form-data upload with a CSV file
 * under the "file" field, runs it through processLeads(), and returns the
 * resulting ProcessResult as-is (the domain model already defines the
 * exact shape the dashboard needs — no extra envelope is added).
 *
 * Thin by design: every actual processing decision lives in
 * processLeads() and the stage modules it composes. This file only
 * validates the HTTP request and maps failures to status codes.
 *
 * The file is read into memory for the duration of this request and never
 * persisted to disk or any store.
 */
export async function POST(request: Request): Promise<NextResponse<ProcessResult | ApiErrorBody>> {
  const contentLength = request.headers.get("content-length");
  if (contentLength && Number(contentLength) > MAX_UPLOAD_BYTES) {
    return NextResponse.json(
      { error: `The uploaded file is too large (max ${MAX_UPLOAD_BYTES / (1024 * 1024)}MB).`, code: "FILE_TOO_LARGE" },
      { status: 413 },
    );
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json(
      { error: "Expected a multipart/form-data request.", code: "INVALID_REQUEST" },
      { status: 400 },
    );
  }

  const file = formData.get(FILE_FIELD_NAME);
  if (!(file instanceof File)) {
    return NextResponse.json(
      { error: `Missing required file field "${FILE_FIELD_NAME}".`, code: "MISSING_FILE" },
      { status: 400 },
    );
  }

  if (file.size === 0) {
    return NextResponse.json({ error: "The uploaded file is empty.", code: "EMPTY_FILE" }, { status: 400 });
  }

  if (file.size > MAX_UPLOAD_BYTES) {
    return NextResponse.json(
      { error: `The uploaded file is too large (max ${MAX_UPLOAD_BYTES / (1024 * 1024)}MB).`, code: "FILE_TOO_LARGE" },
      { status: 413 },
    );
  }

  if (!looksLikeCsv(file)) {
    return NextResponse.json(
      { error: "Expected a .csv file.", code: "UNSUPPORTED_FILE_TYPE" },
      { status: 415 },
    );
  }

  let csvText: string;
  try {
    csvText = await file.text();
  } catch {
    return NextResponse.json(
      { error: "Could not read the uploaded file.", code: "UNREADABLE_FILE" },
      { status: 400 },
    );
  }

  try {
    const result = await processLeads(csvText);
    return NextResponse.json(result, { status: 200 });
  } catch (error) {
    if (error instanceof CsvParseError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: 422 });
    }

    // Never relay raw error content here — it could be an SDK error object,
    // a stack trace, or (in the worst case) something env-derived. Only the
    // message is logged server-side, and only that same fixed, generic
    // message is ever sent back to the client.
    console.error("Unexpected error in POST /api/process:", error instanceof Error ? error.message : error);
    return NextResponse.json(
      { error: "An unexpected error occurred while processing the file.", code: "INTERNAL_ERROR" },
      { status: 500 },
    );
  }
}

const CSV_MIME_TYPES = new Set(["text/csv", "application/vnd.ms-excel", "application/csv", "text/plain"]);

function looksLikeCsv(file: File): boolean {
  if (file.name.toLowerCase().endsWith(".csv")) {
    return true;
  }
  return file.type === "" || CSV_MIME_TYPES.has(file.type);
}
