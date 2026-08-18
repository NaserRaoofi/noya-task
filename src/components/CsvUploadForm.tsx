"use client";

import { useState, type ChangeEvent } from "react";
import { formatFileSize } from "@/utils";
import type { ProcessResult } from "@/types/domain";
import { Dashboard } from "@/components/dashboard/Dashboard";

/** Matches the field name POST /api/process expects — see src/app/api/process/route.ts. */
const FILE_FIELD_NAME = "file";

interface ApiErrorBody {
  error?: string;
  code?: string;
}

type SubmissionState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "success"; result: ProcessResult }
  | { status: "error"; message: string };

/**
 * CSV file picker for the landing page, wired to POST /api/process.
 *
 * Manages its own upload lifecycle (idle -> loading -> success/error) and
 * renders a minimal debug summary of the returned ProcessResult on success
 * — not the dashboard itself, just enough to confirm end-to-end wiring
 * works. Business logic (parsing, scoring, etc.) all lives server-side;
 * this component only calls the API and displays what it returns.
 */
export function CsvUploadForm() {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [submission, setSubmission] = useState<SubmissionState>({ status: "idle" });

  const isLoading = submission.status === "loading";

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    setSelectedFile(event.target.files?.[0] ?? null);
    setSubmission({ status: "idle" });
  }

  async function handleSubmit() {
    // Guards against duplicate submissions alongside the disabled button below.
    if (!selectedFile || isLoading) {
      return;
    }

    setSubmission({ status: "loading" });

    const formData = new FormData();
    formData.append(FILE_FIELD_NAME, selectedFile);

    try {
      const response = await fetch("/api/process", { method: "POST", body: formData });
      const body = await parseJsonSafely(response);

      if (!response.ok) {
        const message =
          isApiErrorBody(body) && body.error
            ? body.error
            : "Something went wrong while processing the file. Please try again.";
        setSubmission({ status: "error", message });
        return;
      }

      setSubmission({ status: "success", result: body as ProcessResult });
    } catch {
      setSubmission({
        status: "error",
        message: "Could not reach the server. Check your connection and try again.",
      });
    }
  }

  return (
    <div className="w-full space-y-6">
      <div className="max-w-xl rounded-lg border border-neutral-200 bg-white p-6 shadow-sm">
        <label
          htmlFor="csv-upload"
          className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-md border-2 border-dashed border-neutral-300 px-6 py-10 text-center transition-colors hover:border-neutral-400"
        >
          <span className="text-sm font-medium text-neutral-700">
            {selectedFile ? selectedFile.name : "Click to select a leads CSV file"}
          </span>
          <span className="text-xs text-neutral-500">
            {selectedFile ? `${formatFileSize(selectedFile.size)} selected` : "CSV files only"}
          </span>
          <input
            id="csv-upload"
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={handleFileChange}
            disabled={isLoading}
          />
        </label>

        <button
          type="button"
          disabled={!selectedFile || isLoading}
          onClick={handleSubmit}
          className="mt-4 w-full rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white transition-opacity disabled:cursor-not-allowed disabled:opacity-40"
        >
          {isLoading ? "Processing…" : "Process Leads"}
        </button>

        {submission.status === "error" && (
          <p role="alert" className="mt-3 text-center text-sm text-red-600">
            {submission.message}
          </p>
        )}
      </div>

      {submission.status === "success" && <Dashboard result={submission.result} />}
    </div>
  );
}

async function parseJsonSafely(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function isApiErrorBody(value: unknown): value is ApiErrorBody {
  return typeof value === "object" && value !== null;
}
