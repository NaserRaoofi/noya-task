import { describe, expect, it } from "vitest";
import type { RawLeadRow } from "@/types/domain";
import { normalizeLead } from "@/lib/normalization/normalizeLead";
import { detectDataQuality } from "./detectDataQuality";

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

/** Runs the real pipeline so far (normalize -> quality) exactly as it will run in production. */
function assess(raw: RawLeadRow) {
  return detectDataQuality(raw, normalizeLead(raw, REFERENCE_DATE));
}

describe("detectDataQuality — junk/test detection", () => {
  it("1. does not flag a clearly valid, normal lead (7216, Viktor Osei)", () => {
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
      salesNotes:
        "buying 3 vans for his delivery business!! asked for fleet pricing, nobody followed up??",
    });

    const result = assess(raw);

    expect(result.isJunk).toBe(false);
    expect(result.junkReason).toBeNull();
    expect(result.missingContactInfo).toBe(false); // valid lead with phone + email
  });

  it("2. flags the real 'Test Test' record (LEAD2625) as junk, citing every signal that fired", () => {
    const raw = rawLead({
      leadId: "LEAD2625",
      dateCreated: "11/07/2025",
      fullName: "Test Test",
      phone: "1234567",
      email: "test@test.com",
      source: "Website",
      vehicleInterest: "test",
      status: "new",
      salesNotes: "testing form",
    });

    const result = assess(raw);

    expect(result.isJunk).toBe(true);
    expect(result.junkReason).toContain("placeholder name");
    expect(result.junkReason).toContain("placeholder vehicle_interest");
    expect(result.junkReason).toContain("placeholder email domain");
    expect(result.junkReason).toContain("phone number too short to be real");
  });

  it("9b. flags the real 'asdf asdf' record (LEAD2330) right at the two-signal threshold", () => {
    const raw = rawLead({
      leadId: "LEAD2330",
      dateCreated: "04/06/2025",
      fullName: "asdf asdf",
      source: "website form",
    });

    const result = assess(raw);

    expect(result.isJunk).toBe(true);
    expect(result.junkReason).toContain("placeholder name");
    expect(result.junkReason).toContain("almost entirely blank");
  });

  it("3 & 10. a real obviously-fake phone number (L-1043, 'John') is noted but NOT enough alone to be junk", () => {
    // sales_notes literally says "obviously fake number" — deliberately not
    // read by this stage. Only one structural signal fires (short phone),
    // which must not be sufficient on its own per the spec's "multiple
    // strong signals" requirement.
    const raw = rawLead({
      leadId: "L-1043",
      fullName: "John",
      phone: "555",
      email: "john@",
      source: "FB Ads",
      vehicleInterest: "Ford F-150",
      budget: "1",
      status: "NEW",
      salesNotes: "obviously fake number",
    });

    const normalized = normalizeLead(raw, REFERENCE_DATE);
    const result = detectDataQuality(raw, normalized);

    expect(normalized.contact.phoneValid).toBe(false); // the bad phone IS visible, just not via junk flagging
    expect(result.isJunk).toBe(false);
    expect(result.junkReason).toBeNull();
  });

  it("5. a real note mentioning 'test drove' (LEAD9317, Alice Dubois) must never be classified as junk", () => {
    const raw = rawLead({
      leadId: "LEAD9317",
      dateCreated: "2025-04-05",
      fullName: "Alice Dubois",
      phone: "752-997-9689",
      email: "alicedubois@gmail.com",
      source: "Website",
      vehicleInterest: "Honda CR-V",
      budget: "~28K",
      tradeIn: "yes",
      status: "dead",
      lastContact: "12/16/2025",
      salesNotes:
        "test drove twice. TWICE. said he loved it. status says dead?? someone dropped the ball",
    });

    const result = assess(raw);

    expect(result.isJunk).toBe(false);
    expect(result.junkReason).toBeNull();
  });

  it("a normal customer name is never treated as placeholder text just because it's a single word", () => {
    const raw = rawLead({
      leadId: "L-1043",
      fullName: "John",
      phone: "788-592-7931", // a real, validly-shaped phone this time
      email: "john.real@example-company.com",
      source: "Referral",
      vehicleInterest: "Toyota Camry",
      status: "new",
    });

    const result = assess(raw);

    expect(result.isJunk).toBe(false);
  });
});

describe("detectDataQuality — date quality", () => {
  it("6a. flags a missing date_created (L-3076, Diana Martinez) as a date-confidence issue", () => {
    const raw = rawLead({
      leadId: "L-3076",
      dateCreated: "",
      fullName: "Diana Martinez",
      phone: "053-852-0810",
      email: "diana.martinez@outlook.com",
      source: "Website",
      vehicleInterest: "Honda Civic",
      budget: "~28K",
      tradeIn: "yes",
      status: "???",
      lastContact: "2026-06-10",
      salesNotes: "left voicemail",
    });

    const result = assess(raw);

    expect(result.dateConfidenceIssues.some((issue) => issue.startsWith("date_created"))).toBe(
      true,
    );
    // last_contact is present and unambiguous, so it shouldn't also be flagged.
    expect(result.dateConfidenceIssues.some((issue) => issue.startsWith("last_contact"))).toBe(
      false,
    );
  });

  it("6b. flags an ambiguous date_created (6950, Avi Martinez) without flagging the blank last_contact", () => {
    const raw = rawLead({
      leadId: "6950",
      dateCreated: "09-03-2026", // day=09, month=03 — both <=12, ambiguous under our fixed dash convention
      fullName: "Avi Martinez",
      phone: "051-138-7572",
      email: "avimartinezgmail.com",
      source: "Instagram",
      vehicleInterest: "Tesla Model 3",
      budget: "28k",
      tradeIn: "2021 Corolla",
      status: "COLD",
      lastContact: "",
      salesNotes: "asked about warranty",
    });

    const result = assess(raw);

    expect(result.dateConfidenceIssues).toContain(
      'date_created is ambiguous (raw: "09-03-2026", interpreted as 2026-03-09)',
    );
    // last_contact is blank, which is a normal "not yet contacted" state, not a quality issue.
    expect(result.dateConfidenceIssues.some((issue) => issue.startsWith("last_contact"))).toBe(
      false,
    );
  });

  it("7. flags a real last_contact-before-date_created relationship problem (LEAD9536, Kevin Peretz)", () => {
    const raw = rawLead({
      leadId: "LEAD9536",
      dateCreated: "2026-04-24",
      fullName: "Kevin Peretz",
      phone: "053-836-4728",
      source: "",
      vehicleInterest: "Honda Civic",
      budget: "30k",
      tradeIn: "yes",
      status: "",
      lastContact: "2025-12-08",
      salesNotes: "didnt like the salesman lol",
    });

    const result = assess(raw);

    expect(result.dateConfidenceIssues).toContain(
      "last_contact (2025-12-08) is before date_created (2026-04-24)",
    );
  });

  it("does not flag a normal, chronologically consistent pair of dates", () => {
    const raw = rawLead({
      leadId: "7216",
      dateCreated: "2025-01-01",
      fullName: "Viktor Osei",
      lastContact: "2025-06-01",
    });

    const result = assess(raw);

    expect(result.dateConfidenceIssues).toHaveLength(0);
  });
});

describe("detectDataQuality — missing contact information", () => {
  it("8. a real lead missing both phone and email (L-1044, David Wilson) is flagged missingContactInfo=true but NOT junk", () => {
    const raw = rawLead({
      leadId: "L-1044",
      dateCreated: "12/16/2025",
      fullName: "David Wilson",
      phone: "",
      email: "",
      source: "facebook",
      vehicleInterest: "sedan, something reliable",
      budget: "under 55k",
      tradeIn: "no",
      status: "COLD",
      lastContact: "12/24/2025",
      salesNotes: "went with competitor",
    });

    const normalized = normalizeLead(raw, REFERENCE_DATE);
    const result = detectDataQuality(raw, normalized);

    expect(normalized.contact.phoneE164).toBeNull();
    expect(normalized.contact.email).toBeNull();
    expect(result.missingContactInfo).toBe(true);
    expect(result.isJunk).toBe(false);
    expect(result.junkReason).toBeNull();
  });

  it("has a usable phone but no email (LEAD2036, Laura Lopez) → missingContactInfo false", () => {
    const raw = rawLead({
      leadId: "LEAD2036",
      dateCreated: "04-11-2025",
      fullName: "Laura Lopez",
      phone: "052-943-6204",
      email: "",
      source: "phone call",
      vehicleInterest: "Nissan Rogue",
      budget: "$45,000",
      tradeIn: "none",
      status: "",
      lastContact: "27-07-2025",
      salesNotes: "asked about warranty",
    });

    const normalized = normalizeLead(raw, REFERENCE_DATE);
    const result = detectDataQuality(raw, normalized);

    expect(normalized.contact.phoneValid).toBe(true);
    expect(normalized.contact.email).toBeNull();
    expect(result.missingContactInfo).toBe(false);
  });

  it("has a usable email but no phone (1257, James Mizrahi) → missingContactInfo false", () => {
    const raw = rawLead({
      leadId: "1257",
      dateCreated: "20-06-2026",
      fullName: "James Mizrahi",
      phone: "",
      email: "jmizrahi3@gmail.com",
      source: "Instagram",
      vehicleInterest: "Jeep Grand Cherokee",
      budget: "40000",
      tradeIn: "yes",
      status: "dead",
      lastContact: "2025-07-26",
      salesNotes: "price too high",
    });

    const normalized = normalizeLead(raw, REFERENCE_DATE);
    const result = detectDataQuality(raw, normalized);

    expect(normalized.contact.phoneE164).toBeNull();
    expect(normalized.contact.emailValid).toBe(true);
    expect(result.missingContactInfo).toBe(false);
  });

  it("an unusable (malformed) email without a phone still counts as missing contact info", () => {
    // L-1043-style: a present-but-invalid email is not "usable" contact info.
    const raw = rawLead({
      leadId: "0",
      fullName: "Jane Doe",
      phone: "",
      email: "not-an-email",
      source: "Referral",
      vehicleInterest: "Toyota Camry",
      status: "new",
    });

    const normalized = normalizeLead(raw, REFERENCE_DATE);
    const result = detectDataQuality(raw, normalized);

    expect(normalized.contact.emailValid).toBe(false);
    expect(result.missingContactInfo).toBe(true);
    expect(result.isJunk).toBe(false); // missing/unusable contact info alone is still not junk
  });
});

describe("detectDataQuality — malformed email (non-junk quality concern)", () => {
  it("4. a real malformed email (6950, Avi Martinez) is visible via normalization, not via junk flagging", () => {
    const raw = rawLead({
      leadId: "6950",
      dateCreated: "2026-01-01",
      fullName: "Avi Martinez",
      phone: "051-138-7572",
      email: "avimartinezgmail.com",
      source: "Instagram",
      vehicleInterest: "Tesla Model 3",
      budget: "28k",
      status: "COLD",
    });

    const normalized = normalizeLead(raw, REFERENCE_DATE);
    const result = detectDataQuality(raw, normalized);

    expect(normalized.contact.emailValid).toBe(false);
    expect(result.isJunk).toBe(false);
  });
});
