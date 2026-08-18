import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseCsv } from "@/lib/csv/parseCsv";
import { matchCannedPhrase } from "./cannedPhrases";
import { validateAIEnrichment } from "./enrichmentSchema";

describe("matchCannedPhrase — real recurring phrases", () => {
  it("1. matches a real recurring phrase deterministically ('asked about warranty', 13 real occurrences)", () => {
    const result = matchCannedPhrase("asked about warranty");

    expect(result).not.toBeNull();
    expect(result?.intentCategory).toBe("warranty_inquiry");
    expect(result?.priceSensitivity).toBe("unknown");
    expect(result?.urgency).toEqual({ flag: false, reason: null });
    expect(result?.competitorMention).toBeNull();
  });

  it("only sets priceSensitivity to 'tight' for the two phrases that explicitly state it ('said budget is tight this year', 'price too high')", () => {
    expect(matchCannedPhrase("said budget is tight this year")?.priceSensitivity).toBe("tight");
    expect(matchCannedPhrase("price too high")?.priceSensitivity).toBe("tight");
    // Every other phrase stays "unknown" — nothing else in the recurring
    // set actually states a price reaction.
    expect(matchCannedPhrase("asked for brochure")?.priceSensitivity).toBe("unknown");
  });

  it("only sets processFailureFlag=true for the one phrase naming a dealership-side (not price/product) shortcoming", () => {
    expect(matchCannedPhrase("didnt like the salesman lol")?.processFailureFlag).toBe(true);
    // A lost sale to a competitor is not itself evidence the dealership
    // dropped the ball, so this stays false.
    expect(matchCannedPhrase("went with competitor")?.processFailureFlag).toBe(false);
  });

  it("never fabricates a named competitor from phrases that only imply one exists", () => {
    expect(matchCannedPhrase("went with competitor")?.competitorMention).toBeNull();
    expect(matchCannedPhrase("wants to compare with other dealer")?.competitorMention).toBeNull();
  });

  it("never fabricates decision-maker guidance from a phrase that only states someone else was present", () => {
    const result = matchCannedPhrase("wife was with him");
    expect(result?.intentCategory).toBe("spouse_present");
    expect(result?.decisionMakerNote).toBeNull();
  });

  it("4. matches a known phrase despite different casing/whitespace formatting", () => {
    // Not a literal second occurrence in the real file (none of the 20
    // recurring phrases have a formatting variant in the actual dataset —
    // verified during STEP 6B's audit) — this proves the normalization
    // itself is safe, using the real phrase's text with altered formatting.
    const result = matchCannedPhrase("  Asked About Warranty  ");
    expect(result?.intentCategory).toBe("warranty_inquiry");
  });

  it("6. handles an empty/whitespace-only sales note deterministically, without a canned-phrase false match", () => {
    expect(matchCannedPhrase("")?.intentCategory).toBe("no_notes_available");
    expect(matchCannedPhrase("   ")?.intentCategory).toBe("no_notes_available");
  });

  it("5. does not match a real, unique/ambiguous note (fleet inquiry, LEAD 7216)", () => {
    const result = matchCannedPhrase(
      "buying 3 vans for his delivery business!! asked for fleet pricing, nobody followed up??",
    );
    expect(result).toBeNull();
  });

  it("5. does not match a short but genuinely context-dependent real note (L-1043)", () => {
    // Short, but requires cross-referencing the lead's phone/email to mean
    // anything — not a stable, self-contained recurring phrase.
    expect(matchCannedPhrase("obviously fake number")).toBeNull();
  });

  it("7. does not classify a real Hebrew note as a canned phrase", () => {
    // 2604, Lior Ben-David
    const result = matchCannedPhrase("אשתו בהריון, צריכים 7 מקומות עד יולי, תקציב פתוח");
    expect(result).toBeNull();
  });

  it("8. every canned-phrase result conforms to AIEnrichment validation", () => {
    const samples = [
      "asked about warranty",
      "requested email only, no calls",
      "left voicemail",
      "went with competitor",
      "said budget is tight this year",
      "didnt like the salesman lol",
      "",
    ];
    for (const note of samples) {
      const result = matchCannedPhrase(note);
      expect(result).not.toBeNull();
      expect(() => validateAIEnrichment(result)).not.toThrow();
    }
  });
});

describe("matchCannedPhrase — full real dataset validation", () => {
  const csvText = readFileSync(join(process.cwd(), "dealership_leads.csv"), "utf-8");
  const rows = parseCsv(csvText);

  it("matches exactly the expected number of rows deterministically, and leaves exactly the known unique/Hebrew notes for the LLM", () => {
    let blankCount = 0;
    let cannedCount = 0;
    const needsLlm: string[] = [];

    for (const row of rows) {
      const result = matchCannedPhrase(row.salesNotes);
      if (result === null) {
        needsLlm.push(row.leadId);
        continue;
      }
      if (row.salesNotes.trim() === "") {
        blankCount++;
      } else {
        cannedCount++;
      }
    }

    expect(rows).toHaveLength(205);
    expect(blankCount).toBe(33);
    expect(cannedCount).toBe(155);
    expect(needsLlm).toHaveLength(17);

    // The 17 leads left for the LLM are exactly the ones with genuinely
    // unique, context-dependent, or non-English notes — not an artifact of
    // an overly narrow or overly broad phrase list.
    expect(needsLlm.sort()).toEqual(
      [
        "7216",
        "L-2753",
        "4150",
        "L-3103",
        "LEAD5557",
        "4119",
        "LEAD9317",
        "L-5033",
        "2638",
        "LEAD4770",
        "4566",
        "L-5040",
        "L-5506",
        "LEAD2625",
        "L-1043",
        "2604",
        "8668",
      ].sort(),
    );
  });
});
