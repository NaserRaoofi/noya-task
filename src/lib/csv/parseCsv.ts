import Papa from "papaparse";
import type { RawLeadRow } from "@/types/domain";

/**
 * Structured error codes for CSV parsing failures, so the API/UI layer can
 * show a specific, useful message instead of a generic failure.
 */
export type CsvParseErrorCode = "EMPTY_CSV" | "MISSING_COLUMNS" | "MALFORMED_CSV";

/** Thrown instead of a generic Error so callers can branch on `code` and show `details`. */
export class CsvParseError extends Error {
  readonly code: CsvParseErrorCode;
  readonly details: string[];

  constructor(code: CsvParseErrorCode, message: string, details: string[] = []) {
    super(message);
    this.name = "CsvParseError";
    this.code = code;
    this.details = details;
  }
}

/** Every RawLeadRow field and the column name it corresponds to in dealership_leads.csv. */
const COLUMNS: { field: keyof RawLeadRow; label: string }[] = [
  { field: "leadId", label: "Lead ID" },
  { field: "dateCreated", label: "date_created" },
  { field: "fullName", label: "Full Name" },
  { field: "phone", label: "phone" },
  { field: "email", label: "Email" },
  { field: "source", label: "source" },
  { field: "vehicleInterest", label: "vehicle_interest" },
  { field: "budget", label: "Budget" },
  { field: "tradeIn", label: "trade_in" },
  { field: "status", label: "status" },
  { field: "lastContact", label: "last_contact" },
  { field: "salesNotes", label: "sales_notes" },
];

/** Case/whitespace/punctuation-insensitive key so "Lead ID", "lead_id", and " lead id " all match the same column. */
function normalizeHeader(header: string): string {
  return header.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
}

const COLUMN_BY_NORMALIZED_LABEL = new Map(COLUMNS.map((c) => [normalizeHeader(c.label), c]));

/**
 * Parses uploaded CSV text into raw lead rows.
 *
 * Preserves every cell exactly as written in the source file — no
 * normalization of dates, phone numbers, emails, status, source, budget,
 * trade-in, or vehicle interest. That belongs to later pipeline stages.
 *
 * Throws CsvParseError (never a generic Error) for empty input, missing
 * required columns, or structurally malformed rows.
 */
export function parseCsv(csvText: string): RawLeadRow[] {
  const withoutBom = csvText.replace(/^\uFEFF/, "");

  if (withoutBom.trim().length === 0) {
    throw new CsvParseError("EMPTY_CSV", "The CSV file is empty.");
  }

  const result = Papa.parse<Record<string, string>>(withoutBom, {
    header: true,
    skipEmptyLines: "greedy",
    transformHeader: (header) => header.trim(),
  });

  const headers = result.meta.fields ?? [];

  if (headers.length === 0 || result.data.length === 0) {
    throw new CsvParseError("EMPTY_CSV", "The CSV file has no data rows.");
  }

  const headerByField = new Map<keyof RawLeadRow, string>();
  for (const header of headers) {
    const column = COLUMN_BY_NORMALIZED_LABEL.get(normalizeHeader(header));
    if (column && !headerByField.has(column.field)) {
      headerByField.set(column.field, header);
    }
  }

  const missingColumns = COLUMNS.filter((c) => !headerByField.has(c.field)).map((c) => c.label);
  if (missingColumns.length > 0) {
    throw new CsvParseError(
      "MISSING_COLUMNS",
      `The CSV is missing required column(s): ${missingColumns.join(", ")}.`,
      missingColumns,
    );
  }

  if (result.errors.length > 0) {
    const details = result.errors.map((e) => `Row ${(e.row ?? -1) + 2}: ${e.message}`);
    throw new CsvParseError(
      "MALFORMED_CSV",
      "The CSV could not be parsed because one or more rows are malformed.",
      details,
    );
  }

  const getHeader = (field: keyof RawLeadRow): string => headerByField.get(field) as string;

  return result.data.map(
    (row): RawLeadRow => ({
      leadId: row[getHeader("leadId")] ?? "",
      dateCreated: row[getHeader("dateCreated")] ?? "",
      fullName: row[getHeader("fullName")] ?? "",
      phone: row[getHeader("phone")] ?? "",
      email: row[getHeader("email")] ?? "",
      source: row[getHeader("source")] ?? "",
      vehicleInterest: row[getHeader("vehicleInterest")] ?? "",
      budget: row[getHeader("budget")] ?? "",
      tradeIn: row[getHeader("tradeIn")] ?? "",
      status: row[getHeader("status")] ?? "",
      lastContact: row[getHeader("lastContact")] ?? "",
      salesNotes: row[getHeader("salesNotes")] ?? "",
    }),
  );
}
