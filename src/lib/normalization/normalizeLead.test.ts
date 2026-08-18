import { describe, expect, it } from "vitest";
import type { RawLeadRow } from "@/types/domain";
import {
  classifyVehicleInterest,
  normalizeBudget,
  normalizeDate,
  normalizeEmail,
  normalizeLead,
  normalizePhone,
  normalizeSource,
  normalizeStatus,
  normalizeTradeIn,
} from "./normalizeLead";

/** A fixed "now" so relative expressions like "last week" are deterministic in tests. */
const REFERENCE_DATE = new Date("2026-08-17T00:00:00.000Z");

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

describe("normalizeDate", () => {
  it("parses ISO dates (unambiguous by format) as high confidence", () => {
    // LEAD5833, Daniel Friedman
    expect(normalizeDate("2025-05-23", REFERENCE_DATE)).toEqual({
      raw: "2025-05-23",
      parsed: "2025-05-23",
      confidence: "high",
    });
  });

  it("parses dash dates (DD-MM-YYYY) as high confidence when the day exceeds 12", () => {
    // 7216, Viktor Osei — day=23 can only be a day, proving the day-first reading
    expect(normalizeDate("23-11-2025", REFERENCE_DATE)).toEqual({
      raw: "23-11-2025",
      parsed: "2025-11-23",
      confidence: "high",
    });
  });

  it("parses dash dates as ambiguous when both components could be day or month", () => {
    // 6950, Avi Martinez
    const result = normalizeDate("09-03-2026", REFERENCE_DATE);
    expect(result.parsed).toBe("2026-03-09"); // day-first convention still applied
    expect(result.confidence).toBe("ambiguous");
  });

  it("parses slash dates (MM/DD/YYYY) as high confidence when the day exceeds 12", () => {
    // 2869, Nicole Martinez — second component (16) can only be a day
    expect(normalizeDate("07/16/2025", REFERENCE_DATE)).toEqual({
      raw: "07/16/2025",
      parsed: "2025-07-16",
      confidence: "high",
    });
  });

  it("parses slash dates as ambiguous when both components could be day or month", () => {
    // 1452, Jen Abutbul
    const result = normalizeDate("05/06/2025", REFERENCE_DATE);
    expect(result.parsed).toBe("2025-05-06"); // month-first convention still applied
    expect(result.confidence).toBe("ambiguous");
  });

  it("resolves the relative expression 'last week' against the reference date, marked ambiguous", () => {
    // L-1927, Shira Smith / LEAD8688, Lucia Levi / 7885, Jennifer Johnson
    const result = normalizeDate("last week", REFERENCE_DATE);
    expect(result.raw).toBe("last week");
    expect(result.parsed).toBe("2026-08-10"); // 7 days before the reference date
    expect(result.confidence).toBe("ambiguous");
  });

  it("marks an empty cell as unparseable rather than inventing a date", () => {
    expect(normalizeDate("", REFERENCE_DATE)).toEqual({
      raw: "",
      parsed: null,
      confidence: "unparseable",
    });
  });

  it("marks unrecognized garbage text as unparseable", () => {
    const result = normalizeDate("not a date", REFERENCE_DATE);
    expect(result.parsed).toBeNull();
    expect(result.confidence).toBe("unparseable");
  });

  it("marks a calendar-invalid date (e.g. day 31 in April) as unparseable instead of silently rolling over", () => {
    const result = normalizeDate("31-04-2025", REFERENCE_DATE);
    expect(result.parsed).toBeNull();
    expect(result.confidence).toBe("unparseable");
  });
});

describe("normalizePhone", () => {
  it("normalizes Israeli international format", () => {
    // 7216, Viktor Osei
    expect(normalizePhone("+972-51-1538552")).toEqual({
      phoneE164: "+972511538552",
      phoneValid: true,
    });
  });

  it("normalizes Israeli local format (leading 0)", () => {
    // LEAD2036, Laura Lopez
    expect(normalizePhone("052-943-6204")).toEqual({
      phoneE164: "+972529436204",
      phoneValid: true,
    });
  });

  it("normalizes US international format with spaces", () => {
    // LEAD9530, Ryan Rivera
    expect(normalizePhone("+1 798 304 1120")).toEqual({
      phoneE164: "+17983041120",
      phoneValid: true,
    });
  });

  it("normalizes US parenthesized local format", () => {
    // 6431, Amanda Friedman
    expect(normalizePhone("(963) 686-5400")).toEqual({
      phoneE164: "+19636865400",
      phoneValid: true,
    });
  });

  it("normalizes US dash-separated format", () => {
    // LEAD7364, Linda Peretz
    expect(normalizePhone("788-592-7931")).toEqual({
      phoneE164: "+17885927931",
      phoneValid: true,
    });
  });

  it("normalizes 10 raw digits with no formatting", () => {
    // 1452, Jen Abutbul
    expect(normalizePhone("2396814644")).toEqual({
      phoneE164: "+12396814644",
      phoneValid: true,
    });
  });

  it("does not fabricate a valid number from obviously invalid short input", () => {
    // L-1043, "John" — sales_notes literally says "obviously fake number"
    expect(normalizePhone("555")).toEqual({ phoneE164: null, phoneValid: false });
    // LEAD2625, "Test Test"
    expect(normalizePhone("1234567")).toEqual({ phoneE164: null, phoneValid: false });
  });

  it("treats an empty cell as absent, not invalid-but-present", () => {
    expect(normalizePhone("")).toEqual({ phoneE164: null, phoneValid: false });
  });
});

describe("normalizeEmail", () => {
  it("trims surrounding whitespace and lowercases a valid address", () => {
    // 1452, Jen Abutbul — trailing space in the raw CSV cell
    expect(normalizeEmail("jenniferabutbul@walla.co.il ")).toEqual({
      email: "jenniferabutbul@walla.co.il",
      emailValid: true,
    });
  });

  it("detects a malformed email (missing @) without dropping the value", () => {
    // 6950, Avi Martinez
    expect(normalizeEmail("avimartinezgmail.com")).toEqual({
      email: "avimartinezgmail.com",
      emailValid: false,
    });
  });

  it("detects a malformed email with nothing after the @", () => {
    // L-1043, "John"
    expect(normalizeEmail("john@")).toEqual({ email: "john@", emailValid: false });
  });

  it("treats a placeholder/test email as syntactically valid — junk detection is a later stage", () => {
    // LEAD2625, "Test Test"
    expect(normalizeEmail("test@test.com")).toEqual({
      email: "test@test.com",
      emailValid: true,
    });
  });

  it("treats an empty cell as absent, not invalid-but-present", () => {
    expect(normalizeEmail("")).toEqual({ email: null, emailValid: false });
  });
});

describe("normalizeStatus", () => {
  it.each([
    ["NEW", "new"],
    ["new", "new"],
    ["COLD", "cold"],
    ["Cold ", "cold"], // 2869-style trailing space in the raw cell
    ["No Answer", "no_answer"],
    ["no answer", "no_answer"],
    ["follow up", "follow_up"],
    ["callback", "callback"],
    ["dead", "dead"],
    ["contacted", "contacted"],
    ["???", "unknown"], // explicit placeholder used throughout the dataset
    ["", "unknown"], // blank cell
  ] as const)("maps raw status %j to %j", (rawStatus, expected) => {
    expect(normalizeStatus(rawStatus)).toBe(expected);
  });

  it("does not infer status from sales_notes — only the status cell is considered", () => {
    // L-2753, Julia Kessler: status is "dead" even though the note describes
    // an active, mishandled lead. Contradiction detection is a later stage.
    expect(normalizeStatus("dead")).toBe("dead");
  });
});

describe("normalizeSource", () => {
  it.each([
    ["Website", "website"],
    ["website form", "website"],
    ["facebook", "facebook"],
    ["Facebook", "facebook"],
    ["FB Ads", "fb_ads"], // kept distinct from organic facebook
    ["walk in", "walk_in"],
    ["Walk-in", "walk_in"],
    ["Google", "google"],
    ["Referral", "referral"],
    ["Cars.com", "cars_com"],
    ["AutoTrader", "autotrader"],
    ["Instagram", "instagram"],
    ["phone call", "phone_call"],
    ["", "unknown"],
  ] as const)("maps raw source %j to %j", (rawSource, expected) => {
    expect(normalizeSource(rawSource)).toBe(expected);
  });
});

describe("normalizeBudget", () => {
  it("parses a dollar-formatted exact figure", () => {
    // LEAD9530, Ryan Rivera
    expect(normalizeBudget("$38,000")).toEqual({ budgetAmount: 38000, budgetType: "exact" });
  });

  it("parses a raw number as exact", () => {
    // 7216, Viktor Osei
    expect(normalizeBudget("55000")).toEqual({ budgetAmount: 55000, budgetType: "exact" });
  });

  it("parses k-shorthand as exact", () => {
    // 6950, Avi Martinez
    expect(normalizeBudget("28k")).toEqual({ budgetAmount: 28000, budgetType: "exact" });
  });

  it("parses a tilde-prefixed figure as approx", () => {
    // 2204, Sarah Davis
    expect(normalizeBudget("~45K")).toEqual({ budgetAmount: 45000, budgetType: "approx" });
  });

  it("parses an 'under Nk' figure as a ceiling, not a point estimate", () => {
    // LEAD5557, Gabriel Rossi
    expect(normalizeBudget("under 60k")).toEqual({ budgetAmount: 60000, budgetType: "ceiling" });
  });

  it("leaves an empty cell as null rather than assuming a figure", () => {
    expect(normalizeBudget("")).toEqual({ budgetAmount: null, budgetType: null });
  });

  it("leaves unparseable/ambiguous text as null rather than guessing", () => {
    expect(normalizeBudget("negotiable")).toEqual({ budgetAmount: null, budgetType: null });
  });
});

describe("normalizeTradeIn", () => {
  it.each([
    ["", false, null],
    ["no", false, null],
    ["none", false, null],
    ["yes", true, null],
  ] as const)("maps raw trade_in %j to hasTradeIn=%j / description=%j", (raw, hasTradeIn, description) => {
    expect(normalizeTradeIn(raw)).toEqual({
      hasTradeIn,
      tradeInDescription: description,
    });
  });

  it("treats free text as a trade-in description, preserved as-is", () => {
    // L-1927, Shira Smith / many other rows
    expect(normalizeTradeIn("2018 Civic 80k mi")).toEqual({
      hasTradeIn: true,
      tradeInDescription: "2018 Civic 80k mi",
    });
  });
});

describe("classifyVehicleInterest", () => {
  it.each([
    ["Toyota Corolla", "specific_model"],
    ["Hyundai Ioniq 5", "specific_model"],
    ["Chevy Silverado", "specific_model"],
    ["SUV - flexible", "category"],
    ["sedan, something reliable", "category"],
    ["electric, any brand", "category"],
    ["not sure yet", "category"],
    ["", "unknown"],
    ["test", "unknown"], // LEAD2625 junk row — not miscategorized as a real model/category
  ] as const)("classifies %j as %j", (raw, expected) => {
    expect(classifyVehicleInterest(raw)).toBe(expected);
  });
});

describe("normalizeLead", () => {
  it("normalizes a full real row (7216, Viktor Osei) end to end", () => {
    const raw = rawLead({
      leadId: "7216",
      dateCreated: "23-11-2025",
      fullName: "Viktor Osei",
      phone: "+972-51-1538552",
      email: "viktor.osei@hotmail.com",
      source: "Website",
      vehicleInterest: "sedan, something reliable",
      budget: "55000",
      tradeIn: "no",
      status: "COLD",
      lastContact: "2026-02-13",
    });

    const result = normalizeLead(raw, REFERENCE_DATE);

    expect(result.createdAt).toEqual({
      raw: "23-11-2025",
      parsed: "2025-11-23",
      confidence: "high",
    });
    expect(result.lastContact).toEqual({
      raw: "2026-02-13",
      parsed: "2026-02-13",
      confidence: "high",
    });
    expect(result.contact).toEqual({
      phoneE164: "+972511538552",
      phoneValid: true,
      email: "viktor.osei@hotmail.com",
      emailValid: true,
    });
    expect(result.deal).toEqual({
      budgetAmount: 55000,
      budgetType: "exact",
      hasTradeIn: false,
      tradeInDescription: null,
      vehicleInterestType: "category",
    });
    expect(result.status).toBe("cold");
    expect(result.source).toBe("website");
  });

  it("normalizes a messy/junk real row (L-1043, 'John') without fabricating anything", () => {
    const raw = rawLead({
      leadId: "L-1043",
      dateCreated: "",
      fullName: "John",
      phone: "555",
      email: "john@",
      source: "FB Ads",
      vehicleInterest: "Ford F-150",
      budget: "1",
      tradeIn: "",
      status: "NEW",
      lastContact: "",
    });

    const result = normalizeLead(raw, REFERENCE_DATE);

    expect(result.createdAt.confidence).toBe("unparseable");
    expect(result.createdAt.parsed).toBeNull();
    expect(result.contact.phoneValid).toBe(false);
    expect(result.contact.phoneE164).toBeNull();
    expect(result.contact.emailValid).toBe(false);
    expect(result.contact.email).toBe("john@");
    expect(result.deal.hasTradeIn).toBe(false);
    expect(result.deal.vehicleInterestType).toBe("specific_model");
    expect(result.status).toBe("new");
    expect(result.source).toBe("fb_ads");
  });
});
