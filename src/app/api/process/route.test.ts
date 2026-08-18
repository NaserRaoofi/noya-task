import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AIEnrichment } from "@/types/domain";

const CSV_PATH = join(process.cwd(), "dealership_leads.csv");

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

const { POST } = await import("./route");

const VALID_ENRICHMENT: AIEnrichment = {
  language: "en",
  noteTranslation: null,
  intentCategory: "other",
  urgency: { flag: false, reason: null },
  priceSensitivity: "unknown",
  decisionMakerNote: null,
  dealType: "retail",
  competitorMention: null,
  processFailureFlag: false,
  loyaltySignal: false,
  statusContradiction: { flag: false, explanation: null },
  rationale: "Mocked enrichment result for API route tests.",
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

function postWithForm(fields: Record<string, File | string> = {}): Request {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    form.append(key, value);
  }
  return new Request("http://localhost/api/process", { method: "POST", body: form });
}

describe("POST /api/process", () => {
  it("13. a request with no file field fails with 400", async () => {
    const response = await POST(postWithForm());

    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error).toBeDefined();
    expect(body).not.toHaveProperty("leads");
  });

  it("14. a non-CSV file upload fails with 415", async () => {
    const file = new File(["not a csv"], "photo.png", { type: "image/png" });

    const response = await POST(postWithForm({ file }));

    expect(response.status).toBe(415);
    const body = await response.json();
    expect(body.error).toMatch(/csv/i);
  });

  it("an empty file fails with 400", async () => {
    const file = new File([], "dealership_leads.csv", { type: "text/csv" });

    const response = await POST(postWithForm({ file }));

    expect(response.status).toBe(400);
  });

  it("a malformed CSV fails with 422 and a specific message, not a generic 500", async () => {
    const malformed = "Lead ID,date_created,Full Name,phone,Email,source,vehicle_interest,Budget,trade_in,status,last_contact,sales_notes\n1,2025-01-01,John,555,a@b.com,Website,Sedan,30000";
    const file = new File([malformed], "bad.csv", { type: "text/csv" });

    const response = await POST(postWithForm({ file }));

    expect(response.status).toBe(422);
    const body = await response.json();
    expect(body.code).toBe("MALFORMED_CSV");
  });

  it("a CSV missing a required column fails with 422", async () => {
    const missingColumn = "Lead ID,date_created,Full Name,phone,Email,source,vehicle_interest,Budget,trade_in,status,last_contact\n1,2025-01-01,John,555-1234,a@b.com,Website,Sedan,30000,no,new,2025-01-02";
    const file = new File([missingColumn], "bad.csv", { type: "text/csv" });

    const response = await POST(postWithForm({ file }));

    expect(response.status).toBe(422);
    const body = await response.json();
    expect(body.code).toBe("MISSING_COLUMNS");
  });

  it("a request over the size limit fails with 413", async () => {
    const huge = new File(["x".repeat(6 * 1024 * 1024)], "huge.csv", { type: "text/csv" });

    const response = await POST(postWithForm({ file: huge }));

    expect(response.status).toBe(413);
  });

  it("15. a valid real CSV upload returns 200 with a well-formed ProcessResult", async () => {
    const csvText = readFileSync(CSV_PATH, "utf-8");
    const file = new File([csvText], "dealership_leads.csv", { type: "text/csv" });

    const response = await POST(postWithForm({ file }));

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.leads).toHaveLength(205);
    expect(Array.isArray(body.duplicates)).toBe(true);
    expect(body.summary).toMatchObject({ totalRows: 205 });
    // The response is the domain model itself, not a wrapping envelope.
    expect(body).not.toHaveProperty("success");
    expect(body).not.toHaveProperty("data");
  });

  it("never leaks the configured API key in a response, even on failure", async () => {
    mockParse.mockReset();
    mockParse.mockRejectedValue(new Error("failure containing test-key somehow"));
    const csvText = readFileSync(CSV_PATH, "utf-8");
    const file = new File([csvText], "dealership_leads.csv", { type: "text/csv" });

    const response = await POST(postWithForm({ file }));
    const bodyText = await response.text();

    expect(bodyText).not.toContain("test-key");
  });
});
