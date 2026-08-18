import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AIEnrichment } from "@/types/domain";

const REFERENCE_DATE = new Date("2026-08-17T00:00:00.000Z");
const CSV_PATH = join(process.cwd(), "dealership_leads.csv");

// Same mocking approach as STEP 6A/6B's enrichLead tests: no real network
// call, no API credits consumed, deterministic.
const mockParse = vi.fn();

vi.mock("@anthropic-ai/sdk", () => {
  class MockAnthropic {
    messages = { parse: mockParse };
    constructor(_options: { apiKey: string }) {
      void _options;
    }
  }
  return { default: MockAnthropic, Anthropic: MockAnthropic };
});

const { processLeads } = await import("./processLeads");
const { CsvParseError } = await import("@/lib/csv/parseCsv");

const VALID_ENRICHMENT: AIEnrichment = {
  language: "en",
  noteTranslation: null,
  intentCategory: "fleet_inquiry",
  urgency: { flag: true, reason: "customer said ready to sign this week" },
  priceSensitivity: "flexible",
  decisionMakerNote: null,
  dealType: "fleet_b2b",
  competitorMention: null,
  processFailureFlag: true,
  loyaltySignal: false,
  statusContradiction: { flag: true, explanation: "status looks inactive but the note describes a live request" },
  rationale: "Mocked enrichment result for orchestration tests.",
};

const ORIGINAL_ENV = { ...process.env };

beforeEach(() => {
  mockParse.mockReset();
  mockParse.mockResolvedValue({ parsed_output: VALID_ENRICHMENT, stop_reason: "end_turn" });
  process.env.ANTHROPIC_API_KEY = "test-key";
  process.env.ANTHROPIC_MODEL = "claude-sonnet-5";
});

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
});

describe("processLeads — real dataset end-to-end", () => {
  it("1 & 2. processes the real dealership_leads.csv successfully, one output lead per input row", async () => {
    const csvText = readFileSync(CSV_PATH, "utf-8");
    const result = await processLeads(csvText, { referenceDate: REFERENCE_DATE });

    expect(result.leads).toHaveLength(205);
    expect(result.summary.totalRows).toBe(205);
  });

  it("3. every output lead has normalized fields populated", async () => {
    const csvText = readFileSync(CSV_PATH, "utf-8");
    const result = await processLeads(csvText, { referenceDate: REFERENCE_DATE });

    for (const lead of result.leads) {
      expect(lead.createdAt).toBeDefined();
      expect(lead.lastContact).toBeDefined();
      expect(lead.contact).toBeDefined();
      expect(lead.deal).toBeDefined();
      expect(typeof lead.status).toBe("string");
      expect(typeof lead.source).toBe("string");
    }
  });

  it("4. every output lead has quality flags", async () => {
    const csvText = readFileSync(CSV_PATH, "utf-8");
    const result = await processLeads(csvText, { referenceDate: REFERENCE_DATE });

    for (const lead of result.leads) {
      expect(typeof lead.quality.isJunk).toBe("boolean");
      expect(typeof lead.quality.missingContactInfo).toBe("boolean");
      expect(Array.isArray(lead.quality.dateConfidenceIssues)).toBe(true);
    }
    expect(result.leads.some((lead) => lead.quality.isJunk)).toBe(true); // sanity: real junk rows exist
  });

  it("5. duplicates are represented as candidates, with leads left untouched (never merged/deleted)", async () => {
    const csvText = readFileSync(CSV_PATH, "utf-8");
    const result = await processLeads(csvText, { referenceDate: REFERENCE_DATE });

    expect(result.duplicates.length).toBeGreaterThan(0);
    expect(result.summary.duplicatePairs).toBe(result.duplicates.length);
    for (const candidate of result.duplicates) {
      expect(result.leads.some((l) => l.id === candidate.leadIdA)).toBe(true);
      expect(result.leads.some((l) => l.id === candidate.leadIdB)).toBe(true);
    }
    // No candidate pair should have silently caused a lead removal.
    expect(result.leads).toHaveLength(205);
  });

  it("6. every lead receives an AI enrichment result (canned or mocked-LLM) — none are left unresolved", async () => {
    const csvText = readFileSync(CSV_PATH, "utf-8");
    const result = await processLeads(csvText, { referenceDate: REFERENCE_DATE });

    const withoutAi = result.leads.filter((lead) => lead.ai === null);
    expect(withoutAi).toHaveLength(0);
  });

  it("7. every lead receives a PriorityScore", async () => {
    const csvText = readFileSync(CSV_PATH, "utf-8");
    const result = await processLeads(csvText, { referenceDate: REFERENCE_DATE });

    for (const lead of result.leads) {
      expect(lead.priority).not.toBeNull();
      expect(lead.priority!.total).toBeGreaterThanOrEqual(0);
      expect(lead.priority!.total).toBeLessThanOrEqual(100);
      expect(["high", "medium", "low"]).toContain(lead.priority!.band);
    }
  });

  it("8. scores are deterministic for a fixed reference date across repeated runs", async () => {
    const csvText = readFileSync(CSV_PATH, "utf-8");
    const first = await processLeads(csvText, { referenceDate: REFERENCE_DATE });
    const second = await processLeads(csvText, { referenceDate: REFERENCE_DATE });

    const firstScores = first.leads.map((l) => ({ id: l.id, total: l.priority!.total, band: l.priority!.band }));
    const secondScores = second.leads.map((l) => ({ id: l.id, total: l.priority!.total, band: l.priority!.band }));
    expect(secondScores).toEqual(firstScores);
  });

  it("9 & 10. canned phrases never invoke Anthropic; only the 17 real leads without a canned match do", async () => {
    const csvText = readFileSync(CSV_PATH, "utf-8");
    await processLeads(csvText, { referenceDate: REFERENCE_DATE });

    // STEP 6B/7 established exactly 17 of 205 real leads need the LLM —
    // the other 188 (155 canned-phrase matches + 33 blank notes) resolve
    // deterministically inside enrichLead without ever reaching this mock.
    expect(mockParse).toHaveBeenCalledTimes(17);
  });

  it("respects a custom AI concurrency limit without changing the result", async () => {
    const csvText = readFileSync(CSV_PATH, "utf-8");
    const result = await processLeads(csvText, { referenceDate: REFERENCE_DATE, aiConcurrency: 1 });

    expect(result.leads).toHaveLength(205);
    expect(mockParse).toHaveBeenCalledTimes(17);
  });
});

describe("processLeads — partial AI failure handling", () => {
  it("a single failing Anthropic call does not fail the batch — that lead's ai stays null, scored on deterministic signals alone", async () => {
    mockParse.mockReset();
    mockParse.mockRejectedValue(new Error("simulated API failure"));

    const csvText = readFileSync(CSV_PATH, "utf-8");
    const result = await processLeads(csvText, { referenceDate: REFERENCE_DATE });

    expect(result.leads).toHaveLength(205);
    // Every lead still gets a priority score even when AI enrichment fails
    // for all 17 leads that needed it.
    for (const lead of result.leads) {
      expect(lead.priority).not.toBeNull();
    }
    // The leads that needed the LLM now have ai: null rather than a thrown error.
    const stillNull = result.leads.filter((lead) => lead.ai === null);
    expect(stillNull.length).toBe(17);
  });

  it("missing ANTHROPIC_API_KEY degrades the same way — the run still completes", async () => {
    delete process.env.ANTHROPIC_API_KEY;

    const csvText = readFileSync(CSV_PATH, "utf-8");
    const result = await processLeads(csvText, { referenceDate: REFERENCE_DATE });

    expect(result.leads).toHaveLength(205);
    expect(mockParse).not.toHaveBeenCalled();
  });
});

describe("processLeads — invalid input fails the whole run", () => {
  it("11. malformed CSV fails with CsvParseError rather than a partial result", async () => {
    const malformed = "Lead ID,date_created,Full Name,phone,Email,source,vehicle_interest,Budget,trade_in,status,last_contact,sales_notes\n1,2025-01-01,John,555,a@b.com,Website,Sedan,30000";

    await expect(processLeads(malformed, { referenceDate: REFERENCE_DATE })).rejects.toThrow(CsvParseError);
  });

  it("12. a CSV missing a required column fails with CsvParseError", async () => {
    const missingColumn = "Lead ID,date_created,Full Name,phone,Email,source,vehicle_interest,Budget,trade_in,status,last_contact\n1,2025-01-01,John,555-1234,a@b.com,Website,Sedan,30000,no,new,2025-01-02";

    await expect(processLeads(missingColumn, { referenceDate: REFERENCE_DATE })).rejects.toThrow(CsvParseError);
  });

  it("an empty CSV fails with CsvParseError", async () => {
    await expect(processLeads("", { referenceDate: REFERENCE_DATE })).rejects.toThrow(CsvParseError);
  });
});
