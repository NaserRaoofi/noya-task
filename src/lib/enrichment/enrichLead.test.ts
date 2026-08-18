import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AIEnrichment, RawLeadRow } from "@/types/domain";
import { normalizeLead } from "@/lib/normalization/normalizeLead";

const REFERENCE_DATE = new Date("2026-08-17T00:00:00.000Z");

/** A note that deliberately does not match any STEP 6B canned phrase, so tests below actually exercise the Anthropic-calling path rather than being short-circuited. */
const UNIQUE_NOTE = "asked several detailed questions about financing terms and trade-in valuation";

function rawLead(overrides: Partial<RawLeadRow>): RawLeadRow {
  return {
    leadId: "0",
    dateCreated: "",
    fullName: "",
    phone: "",
    email: "",
    source: "",
    vehicleInterest: "",
    budget: "",
    tradeIn: "",
    status: "",
    lastContact: "",
    salesNotes: "",
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Mock the Anthropic SDK so no test makes a real network call or consumes
// API credits. `messages.parse` is a per-test-controllable spy; the error
// classes are minimal stand-ins whose `instanceof` checks still work against
// the real anthropicClient.ts code, since that module imports the same
// (mocked) module specifier.
// ---------------------------------------------------------------------------

const mockParse = vi.fn();

vi.mock("@anthropic-ai/sdk", () => {
  class MockAPIError extends Error {
    status?: number;
    constructor(message: string) {
      super(message);
      this.name = "APIError";
    }
  }
  class MockAPIConnectionError extends MockAPIError {
    constructor(message: string) {
      super(message);
      this.name = "APIConnectionError";
    }
  }
  class MockAPIConnectionTimeoutError extends MockAPIConnectionError {
    constructor(message: string) {
      super(message);
      this.name = "APIConnectionTimeoutError";
    }
  }

  class MockAnthropic {
    messages = { parse: mockParse };
    constructor(_options: { apiKey: string }) {
      void _options;
    }
  }

  return {
    default: MockAnthropic,
    Anthropic: MockAnthropic,
    APIError: MockAPIError,
    APIConnectionError: MockAPIConnectionError,
    APIConnectionTimeoutError: MockAPIConnectionTimeoutError,
  };
});

const { enrichLead } = await import("./enrichLead");
const { buildEnrichmentInput, buildEnrichmentPrompt } = await import("./enrichmentPrompt");
const { validateAIEnrichment } = await import("./enrichmentSchema");
const { EnrichmentError } = await import("./anthropicClient");

// The real @anthropic-ai/sdk error classes take (status, error, message,
// headers, type?); the mock above uses a simpler (message) constructor.
// Re-typed here to match what's actually mocked at runtime.
type MockErrorCtor = new (message: string) => Error;
const anthropicSdk = await import("@anthropic-ai/sdk");
const APIError = anthropicSdk.APIError as unknown as MockErrorCtor;
const APIConnectionError = anthropicSdk.APIConnectionError as unknown as MockErrorCtor;
const APIConnectionTimeoutError = anthropicSdk.APIConnectionTimeoutError as unknown as MockErrorCtor;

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
  statusContradiction: { flag: true, explanation: "status is cold but note describes an active fleet request" },
  rationale: "Fleet inquiry with no follow-up; recommend contacting today.",
};

const ORIGINAL_ENV = { ...process.env };

beforeEach(() => {
  mockParse.mockReset();
  process.env.ANTHROPIC_API_KEY = "test-anthropic-key-do-not-leak";
  process.env.ANTHROPIC_MODEL = "claude-sonnet-5";
});

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
});

describe("buildEnrichmentPrompt — prompt construction", () => {
  it("1. includes the lead's normalized context and raw sales_notes in the user message", () => {
    const raw = rawLead({
      leadId: "7216",
      status: "COLD",
      source: "Website",
      vehicleInterest: "sedan, something reliable",
      budget: "55000",
      salesNotes: "buying 3 vans for his delivery business!! asked for fleet pricing, nobody followed up??",
    });
    const normalized = normalizeLead(raw, REFERENCE_DATE);

    const input = buildEnrichmentInput(raw, normalized);
    const { userMessage } = buildEnrichmentPrompt(input);

    expect(userMessage).toContain("sedan, something reliable");
    expect(userMessage).toContain("cold");
    expect(userMessage).toContain("website");
    expect(userMessage).toContain("buying 3 vans for his delivery business");
  });

  it("does not include phone, email, full name, or the Lead ID in the prompt", () => {
    const raw = rawLead({
      leadId: "SECRET-ID",
      fullName: "Should Not Appear",
      phone: "+1 555 000 1111",
      email: "should.not.appear@example.com",
      salesNotes: "asked for brochure",
    });
    const normalized = normalizeLead(raw, REFERENCE_DATE);

    const input = buildEnrichmentInput(raw, normalized);
    const { system, userMessage } = buildEnrichmentPrompt(input);
    const combined = system + userMessage;

    expect(combined).not.toContain("Should Not Appear");
    expect(combined).not.toContain("+1 555 000 1111");
    expect(combined).not.toContain("should.not.appear@example.com");
    expect(combined).not.toContain("SECRET-ID");
  });

  it("7. instructs the model not to fabricate urgency, competitors, budget, or status changes", () => {
    const input = buildEnrichmentInput(rawLead({}), normalizeLead(rawLead({}), REFERENCE_DATE));
    const { system } = buildEnrichmentPrompt(input);

    expect(system).toMatch(/use only evidence/i);
    expect(system).toMatch(/do not fabricate a competitor/i);
    expect(system).toMatch(/do not fabricate urgency/i);
    expect(system).toMatch(/do not fabricate or adjust budget/i);
    expect(system).toMatch(/do not change or reinterpret the lead's status/i);
    expect(system).toMatch(/do not attempt duplicate detection/i);
  });

  it("6. passes non-English (Hebrew) sales_notes through unmodified for the model to interpret", () => {
    // Real note, Lior Ben-David (2604): "his wife is pregnant, they need 7 seats by July, budget is open"
    const hebrewNote = "אשתו בהריון, צריכים 7 מקומות עד יולי, תקציב פתוח";
    const raw = rawLead({ leadId: "2604", salesNotes: hebrewNote });
    const normalized = normalizeLead(raw, REFERENCE_DATE);

    const input = buildEnrichmentInput(raw, normalized);
    const { userMessage } = buildEnrichmentPrompt(input);

    expect(userMessage).toContain(hebrewNote); // untranslated, untouched by our own code
  });
});

describe("validateAIEnrichment — structured response validation", () => {
  it("2. accepts a well-formed AIEnrichment object", () => {
    expect(validateAIEnrichment(VALID_ENRICHMENT)).toEqual(VALID_ENRICHMENT);
  });

  it("3. rejects a response missing a required field", () => {
    const missingRationale: Record<string, unknown> = { ...VALID_ENRICHMENT };
    delete missingRationale.rationale;
    expect(() => validateAIEnrichment(missingRationale)).toThrow(EnrichmentError);
  });

  it("3. rejects a response with an invalid enum value", () => {
    expect(() => validateAIEnrichment({ ...VALID_ENRICHMENT, language: "fr" })).toThrow(EnrichmentError);
  });

  it("3. rejects a response with the wrong type for a boolean field", () => {
    expect(() =>
      validateAIEnrichment({ ...VALID_ENRICHMENT, processFailureFlag: "yes" }),
    ).toThrow(EnrichmentError);
  });

  it("3. rejects a response whose nested urgency object is malformed", () => {
    expect(() =>
      validateAIEnrichment({ ...VALID_ENRICHMENT, urgency: { flag: "true", reason: null } }),
    ).toThrow(EnrichmentError);
  });

  it("3. rejects a competitorMention missing a required sub-field", () => {
    expect(() =>
      validateAIEnrichment({ ...VALID_ENRICHMENT, competitorMention: { name: "Rev Motors" } }),
    ).toThrow(EnrichmentError);
  });

  it("3. rejects a non-object root value", () => {
    expect(() => validateAIEnrichment("not an object")).toThrow(EnrichmentError);
    expect(() => validateAIEnrichment(null)).toThrow(EnrichmentError);
  });

  it("all validation failures carry the INVALID_RESPONSE code", () => {
    try {
      validateAIEnrichment({ ...VALID_ENRICHMENT, dealType: "wholesale" });
      expect.unreachable("expected validateAIEnrichment to throw");
    } catch (error) {
      expect(error).toBeInstanceOf(EnrichmentError);
      expect((error as InstanceType<typeof EnrichmentError>).code).toBe("INVALID_RESPONSE");
    }
  });
});

describe("enrichLead — missing API key", () => {
  it("4. fails safely with MISSING_API_KEY and never calls the API", async () => {
    delete process.env.ANTHROPIC_API_KEY;
    const raw = rawLead({ leadId: "1", salesNotes: UNIQUE_NOTE });
    const normalized = normalizeLead(raw, REFERENCE_DATE);

    const error = await enrichLead(raw, normalized).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(EnrichmentError);
    expect((error as InstanceType<typeof EnrichmentError>).code).toBe("MISSING_API_KEY");
    expect(mockParse).not.toHaveBeenCalled();
  });
});

describe("enrichLead — safe API error handling", () => {
  it("5. maps an Anthropic API error to a typed EnrichmentError without leaking the API key", async () => {
    mockParse.mockRejectedValueOnce(new APIError("invalid x-api-key"));
    const raw = rawLead({ leadId: "1", salesNotes: UNIQUE_NOTE });
    const normalized = normalizeLead(raw, REFERENCE_DATE);

    const error = await enrichLead(raw, normalized).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(EnrichmentError);
    expect((error as InstanceType<typeof EnrichmentError>).code).toBe("API_ERROR");
    expect((error as Error).message).not.toContain("test-anthropic-key-do-not-leak");
  });

  it("5. maps a connection timeout to a typed TIMEOUT error", async () => {
    mockParse.mockRejectedValueOnce(new APIConnectionTimeoutError("timed out"));
    const raw = rawLead({ leadId: "1", salesNotes: UNIQUE_NOTE });
    const normalized = normalizeLead(raw, REFERENCE_DATE);

    const error = await enrichLead(raw, normalized).catch((e: unknown) => e);

    expect((error as InstanceType<typeof EnrichmentError>).code).toBe("TIMEOUT");
  });

  it("5. maps a connection error to a typed NETWORK_ERROR", async () => {
    mockParse.mockRejectedValueOnce(new APIConnectionError("network unreachable"));
    const raw = rawLead({ leadId: "1", salesNotes: UNIQUE_NOTE });
    const normalized = normalizeLead(raw, REFERENCE_DATE);

    const error = await enrichLead(raw, normalized).catch((e: unknown) => e);

    expect((error as InstanceType<typeof EnrichmentError>).code).toBe("NETWORK_ERROR");
  });

  it("5. an unrecognized error type never has its raw content relayed (defense against accidental key leakage)", async () => {
    const secretLookingMessage = `unexpected failure, key=test-anthropic-key-do-not-leak`;
    mockParse.mockRejectedValueOnce(new Error(secretLookingMessage));
    const raw = rawLead({ leadId: "1", salesNotes: UNIQUE_NOTE });
    const normalized = normalizeLead(raw, REFERENCE_DATE);

    const error = await enrichLead(raw, normalized).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(EnrichmentError);
    expect((error as InstanceType<typeof EnrichmentError>).code).toBe("API_ERROR");
    expect((error as Error).message).not.toContain("test-anthropic-key-do-not-leak");
  });

  it("rejects when the model returns no parsed_output", async () => {
    mockParse.mockResolvedValueOnce({ parsed_output: null, stop_reason: "max_tokens" });
    const raw = rawLead({ leadId: "1", salesNotes: UNIQUE_NOTE });
    const normalized = normalizeLead(raw, REFERENCE_DATE);

    const error = await enrichLead(raw, normalized).catch((e: unknown) => e);

    expect((error as InstanceType<typeof EnrichmentError>).code).toBe("INVALID_RESPONSE");
  });

  it("rejects when the model refuses to respond", async () => {
    mockParse.mockResolvedValueOnce({ parsed_output: null, stop_reason: "refusal" });
    const raw = rawLead({ leadId: "1", salesNotes: UNIQUE_NOTE });
    const normalized = normalizeLead(raw, REFERENCE_DATE);

    const error = await enrichLead(raw, normalized).catch((e: unknown) => e);

    expect((error as InstanceType<typeof EnrichmentError>).code).toBe("INVALID_RESPONSE");
  });

  it("rejects when the model returns a structurally invalid parsed_output", async () => {
    mockParse.mockResolvedValueOnce({
      parsed_output: { ...VALID_ENRICHMENT, priceSensitivity: "very cheap please" },
      stop_reason: "end_turn",
    });
    const raw = rawLead({ leadId: "1", salesNotes: UNIQUE_NOTE });
    const normalized = normalizeLead(raw, REFERENCE_DATE);

    const error = await enrichLead(raw, normalized).catch((e: unknown) => e);

    expect((error as InstanceType<typeof EnrichmentError>).code).toBe("INVALID_RESPONSE");
  });
});

describe("enrichLead — success path (mocked)", () => {
  it("returns a validated AIEnrichment when the model responds correctly", async () => {
    mockParse.mockResolvedValueOnce({ parsed_output: VALID_ENRICHMENT, stop_reason: "end_turn" });
    const raw = rawLead({
      leadId: "7216",
      salesNotes: "buying 3 vans for his delivery business!! asked for fleet pricing, nobody followed up??",
    });
    const normalized = normalizeLead(raw, REFERENCE_DATE);

    const result = await enrichLead(raw, normalized);

    expect(result).toEqual(VALID_ENRICHMENT);
    expect(mockParse).toHaveBeenCalledTimes(1);
    const callArgs = mockParse.mock.calls[0][0];
    expect(callArgs.model).toBe("claude-sonnet-5");
    expect(callArgs.messages[0].role).toBe("user");
  });
});

describe("enrichLead — canned-phrase short-circuit (STEP 6B)", () => {
  it("2. a known real canned phrase never calls the Anthropic client", async () => {
    const raw = rawLead({ leadId: "left-voicemail-lead", salesNotes: "left voicemail" });
    const normalized = normalizeLead(raw, REFERENCE_DATE);

    const result = await enrichLead(raw, normalized);

    expect(result.intentCategory).toBe("voicemail_left");
    expect(mockParse).not.toHaveBeenCalled();
  });

  it("2. works even with no ANTHROPIC_API_KEY set at all, since the canned path never needs it", async () => {
    delete process.env.ANTHROPIC_API_KEY;
    const raw = rawLead({ leadId: "warranty-lead", salesNotes: "asked about warranty" });
    const normalized = normalizeLead(raw, REFERENCE_DATE);

    const result = await enrichLead(raw, normalized);

    expect(result.intentCategory).toBe("warranty_inquiry");
    expect(mockParse).not.toHaveBeenCalled();
  });

  it("3. an unknown/unique real note still calls the Anthropic client as before", async () => {
    mockParse.mockResolvedValueOnce({ parsed_output: VALID_ENRICHMENT, stop_reason: "end_turn" });
    const raw = rawLead({
      leadId: "L-5506",
      salesNotes:
        "wants Tucson hybrid ASAP, trade-in 2019 Mazda3 60k miles, said 'ready to sign this week', call after 17:00 only",
    });
    const normalized = normalizeLead(raw, REFERENCE_DATE);

    await enrichLead(raw, normalized);

    expect(mockParse).toHaveBeenCalledTimes(1);
  });
});

describe("enrichLead — cost/call-count proof against the full real dataset (STEP 6B)", () => {
  it("6. calls the Anthropic client only for the 17 leads whose notes are not canned, out of 205 total", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { parseCsv } = await import("@/lib/csv/parseCsv");

    mockParse.mockResolvedValue({ parsed_output: VALID_ENRICHMENT, stop_reason: "end_turn" });

    const csvText = readFileSync(join(process.cwd(), "dealership_leads.csv"), "utf-8");
    const rawRows = parseCsv(csvText);
    expect(rawRows).toHaveLength(205);

    const results = await Promise.all(
      rawRows.map((raw) => enrichLead(raw, normalizeLead(raw, REFERENCE_DATE))),
    );

    expect(results).toHaveLength(205);
    // Proves the optimization: only the leads with genuinely unique/
    // context-dependent/non-English notes reach the Anthropic client.
    expect(mockParse).toHaveBeenCalledTimes(17);
  });
});
