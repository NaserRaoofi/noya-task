import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Lead, RawLeadRow } from "@/types/domain";
import { parseCsv } from "@/lib/csv/parseCsv";
import { normalizeLead } from "@/lib/normalization/normalizeLead";
import { detectDataQuality } from "@/lib/quality/detectDataQuality";
import { findDuplicates } from "./findDuplicates";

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

/** Builds a full Lead the same way the (future) API orchestration will: raw -> normalize -> quality. */
function buildLead(raw: RawLeadRow): Lead {
  const normalized = normalizeLead(raw, REFERENCE_DATE);
  const quality = detectDataQuality(raw, normalized);
  return {
    id: raw.leadId,
    raw,
    fullName: raw.fullName,
    createdAt: normalized.createdAt,
    lastContact: normalized.lastContact,
    contact: normalized.contact,
    source: normalized.source,
    status: normalized.status,
    deal: normalized.deal,
    ai: null,
    priority: null,
    quality,
    duplicateOf: null,
  };
}

function findPair(candidates: ReturnType<typeof findDuplicates>, idA: string, idB: string) {
  return candidates.find(
    (c) =>
      (c.leadIdA === idA && c.leadIdB === idB) || (c.leadIdA === idB && c.leadIdB === idA),
  );
}

describe("findDuplicates — exact phone match", () => {
  it("1. flags an exact normalized phone match as high confidence (2771/L-3496, Stephanie Dahan)", () => {
    // Real pair: same phone digits, formatted differently. Only one side has an email.
    const a = buildLead(
      rawLead({
        leadId: "2771",
        fullName: "Stephanie  Dahan",
        phone: "9722315051",
        email: "",
      }),
    );
    const b = buildLead(
      rawLead({
        leadId: "L-3496",
        fullName: "Stephanie Dahan",
        phone: "(972) 231-5051",
        email: "stephanie.dahan@gmail.com",
      }),
    );

    const candidate = findPair(findDuplicates([a, b]), "2771", "L-3496");

    expect(candidate).toBeDefined();
    expect(candidate?.confidence).toBe("high");
    expect(candidate?.matchedOn).toContain("phone");
    expect(candidate?.matchedOn).not.toContain("email"); // one side has no email at all
  });
});

describe("findDuplicates — exact email match", () => {
  it("2. flags an exact normalized email match as high confidence (L-3267/7381, Jessica Friedman/Freedman)", () => {
    // Real pair: same phone AND same email, misspelled last name.
    const a = buildLead(
      rawLead({
        leadId: "L-3267",
        fullName: "Jessica Friedman",
        phone: "(478) 543-6238",
        email: "jessica.friedman@walla.co.il",
      }),
    );
    const b = buildLead(
      rawLead({
        leadId: "7381",
        fullName: "Jessica Freedman",
        phone: "4785436238",
        email: "jessica.friedman@walla.co.il",
      }),
    );

    const candidate = findPair(findDuplicates([a, b]), "L-3267", "7381");

    expect(candidate).toBeDefined();
    expect(candidate?.confidence).toBe("high");
    expect(candidate?.matchedOn).toEqual(expect.arrayContaining(["phone", "email", "name"]));
  });
});

describe("findDuplicates — fuzzy name matching", () => {
  it("3a. a real fuzzy last-name spelling variant (6950-style, Eitan Shapira/Shapiro) corroborates a phone match", () => {
    const a = buildLead(
      rawLead({ leadId: "4727", fullName: "Eitan Shapira", phone: "4363234155", email: "" }),
    );
    const b = buildLead(
      rawLead({
        leadId: "L-9779",
        fullName: "Eitan Shapiro",
        phone: "(436) 323-4155",
        email: "eitanshapiro@yahoo.com",
      }),
    );

    const candidate = findPair(findDuplicates([a, b]), "4727", "L-9779");

    expect(candidate?.matchedOn).toContain("name");
    expect(candidate?.confidence).toBe("high"); // driven by phone, not name
  });

  it("3b & 7. a name-only match (no phone/email on either side) is 'medium', never 'high'", () => {
    // Synthetic: the real dataset's fuzzy-name pairs are all also phone
    // matches, so this isolates the name-only pathway on its own.
    const a = buildLead(rawLead({ leadId: "A1", fullName: "Jon Sorensen" }));
    const b = buildLead(rawLead({ leadId: "A2", fullName: "Jonathan Sorensen" }));

    const candidate = findPair(findDuplicates([a, b]), "A1", "A2");

    expect(candidate).toBeDefined();
    expect(candidate?.confidence).toBe("medium");
    expect(candidate?.matchedOn).toEqual(["name"]);
  });

  it("8. a real identical-name pair that is actually two different people is NOT flagged (Pedro Levi, 7492/L-3248)", () => {
    const a = buildLead(
      rawLead({
        leadId: "7492",
        fullName: "Pedro Levi",
        phone: "+972-50-7784575",
        email: "plevi96@outlook.com",
      }),
    );
    const b = buildLead(
      rawLead({
        leadId: "L-3248",
        fullName: "Pedro Levi",
        phone: "5353221126",
        email: "plevi69@hotmail.com",
      }),
    );

    const candidates = findDuplicates([a, b]);

    // Exact name match, but phone AND email both actively disagree —
    // real, disconfirming evidence they're different customers.
    expect(candidates).toHaveLength(0);
  });
});

describe("findDuplicates — missing and invalid contact values never match", () => {
  it("4. two leads with blank phone/email are never matched on contact info", () => {
    const a = buildLead(rawLead({ leadId: "M1", fullName: "Alpha One" }));
    const b = buildLead(rawLead({ leadId: "M2", fullName: "Beta Two" }));

    expect(findDuplicates([a, b])).toHaveLength(0);
  });

  it("5. two leads sharing the exact same invalid/garbage phone digits are not matched", () => {
    // Both use the same too-short "555"-style garbage value.
    const a = buildLead(rawLead({ leadId: "G1", fullName: "Alpha One", phone: "555" }));
    const b = buildLead(rawLead({ leadId: "G2", fullName: "Beta Two", phone: "555" }));

    expect(findDuplicates([a, b])).toHaveLength(0);
  });
});

describe("findDuplicates — pair bookkeeping", () => {
  it("6. never returns the same pair twice, in either order, across the full real dataset", () => {
    const csvText = readFileSync(join(process.cwd(), "dealership_leads.csv"), "utf-8");
    const leads = parseCsv(csvText).map(buildLead);

    const candidates = findDuplicates(leads);
    const keys = candidates.map((c) => [c.leadIdA, c.leadIdB].sort().join("|"));

    expect(new Set(keys).size).toBe(keys.length);
  });

  it("never matches a lead against itself", () => {
    const a = buildLead(
      rawLead({ leadId: "SAME", fullName: "Solo Person", phone: "788-592-7931" }),
    );

    expect(findDuplicates([a, a])).toHaveLength(0);
  });
});

describe("findDuplicates — full real dataset validation", () => {
  const csvText = readFileSync(join(process.cwd(), "dealership_leads.csv"), "utf-8");
  const leads = parseCsv(csvText).map(buildLead);
  const candidates = findDuplicates(leads);

  it("finds every known real duplicate pair (validated independently against the raw CSV)", () => {
    const expectedPairs: [string, string][] = [
      ["1452", "6728"],
      ["2771", "L-3496"],
      ["2869", "L-7818"],
      ["LEAD4228", "LEAD5844"],
      ["4727", "L-9779"],
      ["L-3442", "L-5088"],
      ["L-3267", "7381"],
      ["L-3881", "LEAD9270"],
      ["LEAD4501", "LEAD6085"],
      ["LEAD6590", "LEAD8921"],
      ["5526", "8342"],
      ["7211", "3091"],
    ];

    for (const [idA, idB] of expectedPairs) {
      expect(findPair(candidates, idA, idB), `expected ${idA}/${idB} to be flagged`).toBeDefined();
    }
  });

  it("does not flag any of the known same-name-different-person pairs", () => {
    const namesakePairs: [string, string][] = [
      ["7492", "L-3248"], // Pedro Levi
      ["LEAD5961", "L-4390"], // Brian Sanchez
      ["L-6133", "L-5286"], // Carlos Davis
      ["LEAD9474", "LEAD2562"], // James Abutbul
      ["8967", "7246"], // Fatima Gonzalez
      ["1612", "LEAD5240"], // Carlos Mizrahi
      ["7319", "L-9824"], // Jennifer Katz
      ["7947", "L-1891"], // Rachel Rodriguez
      ["1998", "L-5806"], // Nicole Thompson
    ];

    for (const [idA, idB] of namesakePairs) {
      expect(
        findPair(candidates, idA, idB),
        `did not expect ${idA}/${idB} to be flagged — different phone and email on file`,
      ).toBeUndefined();
    }
  });

  it("produces no self-matches and no reverse-duplicate pairs", () => {
    expect(candidates.every((c) => c.leadIdA !== c.leadIdB)).toBe(true);
    const keys = candidates.map((c) => [c.leadIdA, c.leadIdB].sort().join("|"));
    expect(new Set(keys).size).toBe(keys.length);
  });
});
