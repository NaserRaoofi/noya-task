import { describe, expect, it } from "vitest";
import { CsvParseError, parseCsv } from "./parseCsv";

const HEADER =
  "Lead ID,date_created,Full Name,phone,Email,source,vehicle_interest,Budget,trade_in,status,last_contact,sales_notes";

/**
 * Four real rows from dealership_leads.csv, verbatim — chosen because they
 * exercise quoted comma-containing fields (vehicle_interest, Budget,
 * sales_notes), an empty Email/status cell, and a trailing space inside an
 * email value that must survive parsing unchanged.
 */
const VALID_ROWS = [
  '7216,23-11-2025,Viktor Osei,+972-51-1538552,viktor.osei@hotmail.com,Website,"sedan, something reliable",55000,no,COLD,2026-02-13,"buying 3 vans for his delivery business!! asked for fleet pricing, nobody followed up??"',
  'LEAD9530,15-04-2025,Ryan Rivera,+1 798 304 1120,ryanrivera@outlook.com,website form,Hyundai Tucson,"$38,000",none,NEW,21-05-2025,asked for brochure',
  'LEAD2036,04-11-2025,Laura Lopez,052-943-6204,,phone call,Nissan Rogue,"$45,000",none,,27-07-2025,asked about warranty',
  "1452,05/06/2025,Jen Abutbul,2396814644,jenniferabutbul@walla.co.il ,Referral,Toyota Corolla,55000,none,contacted,2025-02-13,went with competitor",
];

const VALID_CSV = [HEADER, ...VALID_ROWS].join("\n");

describe("parseCsv", () => {
  it("parses a valid dealership-style CSV and preserves raw values without normalization", () => {
    const rows = parseCsv(VALID_CSV);

    expect(rows).toHaveLength(4);

    expect(rows[0]).toEqual({
      leadId: "7216",
      dateCreated: "23-11-2025", // not parsed into a Date / ISO string
      fullName: "Viktor Osei",
      phone: "+972-51-1538552",
      email: "viktor.osei@hotmail.com",
      source: "Website",
      vehicleInterest: "sedan, something reliable", // comma inside quotes preserved as one field
      budget: "55000",
      tradeIn: "no",
      status: "COLD", // not canonicalized to lowercase
      lastContact: "2026-02-13",
      salesNotes:
        "buying 3 vans for his delivery business!! asked for fleet pricing, nobody followed up??",
    });

    // Budget kept as raw "$38,000" text, not parsed into a number.
    expect(rows[1].budget).toBe("$38,000");

    // Empty cells preserved as empty strings, not dropped or defaulted.
    expect(rows[2].email).toBe("");
    expect(rows[2].status).toBe("");

    // Trailing whitespace inside a value is preserved exactly (not trimmed) —
    // normalization/quality stages depend on seeing this as-is later.
    expect(rows[3].email).toBe("jenniferabutbul@walla.co.il ");
  });

  it("strips a UTF-8 BOM before parsing (as present in the real dealership_leads.csv)", () => {
    const rows = parseCsv("\uFEFF" + VALID_CSV);

    expect(rows).toHaveLength(4);
    expect(rows[0].leadId).toBe("7216");
  });

  it("trims whitespace around column headers", () => {
    const paddedHeader =
      " Lead ID , date_created ,Full Name, phone ,Email,source,vehicle_interest,Budget,trade_in,status,last_contact,sales_notes ";
    const csv = [paddedHeader, VALID_ROWS[0]].join("\n");

    const rows = parseCsv(csv);

    expect(rows).toHaveLength(1);
    expect(rows[0].leadId).toBe("7216");
    expect(rows[0].fullName).toBe("Viktor Osei");
  });

  it("throws EMPTY_CSV for an empty string", () => {
    expect(() => parseCsv("")).toThrow(CsvParseError);
    try {
      parseCsv("");
    } catch (error) {
      expect(error).toBeInstanceOf(CsvParseError);
      expect((error as CsvParseError).code).toBe("EMPTY_CSV");
    }
  });

  it("throws EMPTY_CSV for a whitespace-only string", () => {
    expect(() => parseCsv("   \n  \n")).toThrow(CsvParseError);
    try {
      parseCsv("   \n  \n");
    } catch (error) {
      expect((error as CsvParseError).code).toBe("EMPTY_CSV");
    }
  });

  it("throws EMPTY_CSV when the header is present but there are no data rows", () => {
    try {
      parseCsv(HEADER);
      expect.unreachable("expected parseCsv to throw");
    } catch (error) {
      expect(error).toBeInstanceOf(CsvParseError);
      expect((error as CsvParseError).code).toBe("EMPTY_CSV");
    }
  });

  it("throws MISSING_COLUMNS when a required column is absent from the header", () => {
    const headerWithoutNotes =
      "Lead ID,date_created,Full Name,phone,Email,source,vehicle_interest,Budget,trade_in,status,last_contact";
    const rowWithoutNotes =
      "7216,23-11-2025,Viktor Osei,+972-51-1538552,viktor.osei@hotmail.com,Website,sedan,55000,no,COLD,2026-02-13";
    const csv = [headerWithoutNotes, rowWithoutNotes].join("\n");

    try {
      parseCsv(csv);
      expect.unreachable("expected parseCsv to throw");
    } catch (error) {
      expect(error).toBeInstanceOf(CsvParseError);
      expect((error as CsvParseError).code).toBe("MISSING_COLUMNS");
      expect((error as CsvParseError).details).toContain("sales_notes");
    }
  });

  it("throws MALFORMED_CSV when a row has fewer fields than the header", () => {
    const truncatedRow = "9999,2025-01-01,John Doe,555-1234,john@example.com,Website,Sedan,30000";
    const csv = [HEADER, truncatedRow].join("\n");

    try {
      parseCsv(csv);
      expect.unreachable("expected parseCsv to throw");
    } catch (error) {
      expect(error).toBeInstanceOf(CsvParseError);
      expect((error as CsvParseError).code).toBe("MALFORMED_CSV");
      expect((error as CsvParseError).details.length).toBeGreaterThan(0);
    }
  });

  it("skips trailing blank lines rather than treating them as malformed rows", () => {
    const csvWithTrailingBlankLines = [HEADER, VALID_ROWS[0], "", "  ", ""].join("\n");

    const rows = parseCsv(csvWithTrailingBlankLines);

    expect(rows).toHaveLength(1);
  });
});
