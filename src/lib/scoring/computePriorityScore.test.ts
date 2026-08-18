import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { AIEnrichment, DuplicateCandidate, Lead, RawLeadRow } from "@/types/domain";
import { parseCsv } from "@/lib/csv/parseCsv";
import { normalizeLead } from "@/lib/normalization/normalizeLead";
import { detectDataQuality } from "@/lib/quality/detectDataQuality";
import { findDuplicates } from "@/lib/duplicates/findDuplicates";
import { matchCannedPhrase } from "@/lib/enrichment/cannedPhrases";
import { computePriorityScore } from "./computePriorityScore";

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

function neutralAi(overrides: Partial<AIEnrichment> = {}): AIEnrichment {
  return {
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
    rationale: "test fixture",
    ...overrides,
  };
}

/** Builds a Lead using the real pipeline stages (normalize -> quality), with a caller-supplied (or canned-phrase-derived) AIEnrichment — mirrors how orchestration will eventually assemble one, without ever calling Claude. */
function buildLead(raw: RawLeadRow, ai: AIEnrichment | null = null): Lead {
  const normalized = normalizeLead(raw, REFERENCE_DATE);
  const quality = detectDataQuality(raw, normalized);
  const resolvedAi = ai ?? matchCannedPhrase(raw.salesNotes);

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
    ai: resolvedAi,
    priority: null,
    quality,
    duplicateOf: null,
  };
}

function sumBreakdown(score: ReturnType<typeof computePriorityScore>): number {
  return score.breakdown.reduce((sum, entry) => sum + entry.points, 0);
}

describe("computePriorityScore — core scenarios", () => {
  it("1. a high-intent lead (fleet inquiry, real note 7216) scores high with a rich breakdown", () => {
    const raw = rawLead({
      leadId: "7216",
      status: "COLD",
      budget: "55000",
      tradeIn: "no",
      vehicleInterest: "sedan, something reliable",
      lastContact: "2026-02-13",
    });
    const ai = neutralAi({
      intentCategory: "fleet_inquiry",
      urgency: { flag: true, reason: "Fleet purchase pending, no follow-up yet." },
      dealType: "fleet_b2b",
      processFailureFlag: true,
      statusContradiction: { flag: true, explanation: "Status is cold but this is an active fleet inquiry." },
    });

    const score = computePriorityScore(buildLead(raw, ai), [], REFERENCE_DATE);

    expect(score.band).toBe("high");
    expect(score.total).toBeGreaterThanOrEqual(60);
    expect(score.breakdown.length).toBeGreaterThan(3);
  });

  it("2. an urgent lead (ai.urgency.flag) contributes a large, clearly-labeled factor", () => {
    const raw = rawLead({ leadId: "1", status: "new" });
    const ai = neutralAi({ urgency: { flag: true, reason: "Lease ends March 31." } });

    const score = computePriorityScore(buildLead(raw, ai), [], REFERENCE_DATE);

    const urgencyEntry = score.breakdown.find((b) => b.factor === "Urgency signal");
    expect(urgencyEntry).toBeDefined();
    expect(urgencyEntry?.points).toBeGreaterThan(0);
    expect(urgencyEntry?.reason).toContain("Lease ends");
  });

  it("3. a low-intent lead (real canned phrase 'just browsing') scores low", () => {
    const raw = rawLead({ leadId: "1", status: "new", salesNotes: "just browsing" });

    const score = computePriorityScore(buildLead(raw), [], REFERENCE_DATE);

    expect(score.total).toBeLessThan(30);
  });

  it("4. a not-interested lead (real canned phrase 'not interested') is penalized and stays low", () => {
    const raw = rawLead({ leadId: "1", status: "cold", salesNotes: "not interested" });

    const score = computePriorityScore(buildLead(raw), [], REFERENCE_DATE);

    expect(score.band).toBe("low");
    expect(score.breakdown.find((b) => b.factor === "Customer stated a negative outcome")).toBeDefined();
  });

  it("5. a competitor-lost lead (real canned phrase 'went with competitor') is penalized and stays low", () => {
    // 1452, Jen Abutbul
    const raw = rawLead({ leadId: "1452", status: "contacted", salesNotes: "went with competitor" });

    const score = computePriorityScore(buildLead(raw), [], REFERENCE_DATE);

    expect(score.band).toBe("low");
    expect(score.breakdown.find((b) => b.factor === "Customer stated a negative outcome")).toBeDefined();
  });

  it("6. a missing-contact lead (real L-1044, David Wilson) is NOT penalized for the gap, just gets no contactability bonus", () => {
    const raw = rawLead({
      leadId: "L-1044",
      fullName: "David Wilson",
      phone: "",
      email: "",
      status: "cold",
      salesNotes: "went with competitor",
    });

    const lead = buildLead(raw);
    const score = computePriorityScore(lead, [], REFERENCE_DATE);

    expect(lead.quality.missingContactInfo).toBe(true);
    expect(score.breakdown.some((b) => b.factor === "Has usable contact information")).toBe(false);
    // The only negative contribution present is the genuine customer signal, not the missing contact info.
    expect(score.breakdown.every((b) => b.points >= 0 || b.factor === "Customer stated a negative outcome" || b.factor.startsWith("Score"))).toBe(true);
  });

  it("7. a junk/test record (real LEAD2625, 'Test Test') never scores as a real opportunity", () => {
    const raw = rawLead({
      leadId: "LEAD2625",
      fullName: "Test Test",
      phone: "1234567",
      email: "test@test.com",
      source: "Website",
      vehicleInterest: "test",
      status: "new",
      salesNotes: "testing form",
    });
    const lead = buildLead(raw);
    expect(lead.quality.isJunk).toBe(true); // sanity check on STEP 4's detector

    // Even with a maximally strong (fabricated) AI signal, junk overrides it.
    const scoreWithStrongAi = computePriorityScore(
      { ...lead, ai: neutralAi({ urgency: { flag: true, reason: "x" }, dealType: "fleet_b2b" }) },
      [],
      REFERENCE_DATE,
    );

    expect(scoreWithStrongAi.total).toBe(0);
    expect(scoreWithStrongAi.band).toBe("low");
    expect(scoreWithStrongAi.breakdown).toHaveLength(1);
    expect(scoreWithStrongAi.breakdown[0].factor).toContain("junk");
  });

  it("8. a stale lead (old last_contact, still-open status) gets a positive staleness factor, not a penalty", () => {
    const raw = rawLead({
      leadId: "1",
      status: "cold",
      dateCreated: "2025-01-01",
      lastContact: "2025-01-15", // ~19 months before the reference date
    });

    const score = computePriorityScore(buildLead(raw), [], REFERENCE_DATE);

    const staleEntry = score.breakdown.find((b) => b.factor.startsWith("Stale"));
    expect(staleEntry).toBeDefined();
    expect(staleEntry?.points).toBeGreaterThan(0);
  });

  it("a stale lead with status 'dead' does NOT get a staleness bonus — there's nothing to re-surface", () => {
    const raw = rawLead({
      leadId: "1",
      status: "dead",
      lastContact: "2025-01-15",
    });

    const score = computePriorityScore(buildLead(raw), [], REFERENCE_DATE);

    expect(score.breakdown.some((b) => b.factor.startsWith("Stale"))).toBe(false);
  });

  it("9. strong AI signal + weak/empty deterministic data still scores meaningfully high", () => {
    const raw = rawLead({ leadId: "1", status: "cold" }); // no budget, no trade-in, no vehicle, no contact
    const ai = neutralAi({
      urgency: { flag: true, reason: "Deadline stated." },
      statusContradiction: { flag: true, explanation: "Active interest despite cold status." },
    });

    const score = computePriorityScore(buildLead(raw, ai), [], REFERENCE_DATE);

    expect(score.total).toBeGreaterThanOrEqual(55);
  });

  it("10. strong deterministic signal + no AI data (ai: null) still contributes real points", () => {
    const raw = rawLead({
      leadId: "1",
      status: "new",
      phone: "788-592-7931",
      budget: "60000",
      tradeIn: "2018 Civic 80k mi",
      vehicleInterest: "Toyota Corolla",
    });

    // Force ai: null explicitly — buildLead's canned-phrase fallback would
    // otherwise resolve blank sales_notes to a neutral (non-null) result.
    const lead: Lead = { ...buildLead(raw), ai: null };
    expect(lead.ai).toBeNull();
    const score = computePriorityScore(lead, [], REFERENCE_DATE);

    expect(score.total).toBeGreaterThan(0);
    expect(score.breakdown.some((b) => b.factor === "Above-average deal size")).toBe(true);
  });

  it("11a. an extreme positive combination is clamped to 100 with the clamp shown in the breakdown", () => {
    const raw = rawLead({
      leadId: "1",
      status: "cold",
      budget: "60000",
      tradeIn: "2018 Civic 80k mi",
      vehicleInterest: "Toyota Corolla",
      phone: "788-592-7931",
      lastContact: "2025-01-01",
    });
    const ai = neutralAi({
      urgency: { flag: true, reason: "x" },
      processFailureFlag: true,
      statusContradiction: { flag: true, explanation: "x" },
      dealType: "fleet_b2b",
      competitorMention: { name: "Rev Motors", price: 30000 },
      loyaltySignal: true,
      priceSensitivity: "flexible",
    });

    const score = computePriorityScore(buildLead(raw, ai), [], REFERENCE_DATE);

    expect(score.total).toBe(100);
    expect(score.breakdown.some((b) => b.factor === "Score ceiling applied")).toBe(true);
  });

  it("11b. an extreme negative combination is clamped to 0 with the clamp shown in the breakdown", () => {
    // status dead (-15) + "not interested" (-20) + confirmed duplicate (-40)
    // stack well past the floor, with only small deterministic bonuses to offset them.
    const raw = rawLead({ leadId: "1", status: "dead", budget: "20000", salesNotes: "not interested" });
    const lead: Lead = { ...buildLead(raw), duplicateOf: "999" };

    const score = computePriorityScore(lead, [], REFERENCE_DATE);

    expect(score.total).toBe(0);
    expect(score.breakdown.some((b) => b.factor === "Score floor applied")).toBe(true);
  });

  it("12. every breakdown entry is explainable (has a factor and a non-empty reason), and points sum exactly to total", () => {
    const raw = rawLead({
      leadId: "7216",
      status: "COLD",
      budget: "55000",
      lastContact: "2026-02-13",
    });
    const ai = neutralAi({ urgency: { flag: true, reason: "Ready to sign this week." } });

    const score = computePriorityScore(buildLead(raw, ai), [], REFERENCE_DATE);

    expect(score.breakdown.length).toBeGreaterThan(0);
    for (const entry of score.breakdown) {
      expect(entry.factor.length).toBeGreaterThan(0);
      expect(entry.reason.length).toBeGreaterThan(0);
      expect(typeof entry.points).toBe("number");
    }
    expect(sumBreakdown(score)).toBe(score.total);
  });

  it("13. is fully deterministic — identical input produces identical output every time", () => {
    const raw = rawLead({
      leadId: "7216",
      status: "COLD",
      budget: "55000",
      tradeIn: "no",
      lastContact: "2026-02-13",
    });
    const ai = neutralAi({ urgency: { flag: true, reason: "x" }, loyaltySignal: true });
    const lead = buildLead(raw, ai);

    const first = computePriorityScore(lead, [], REFERENCE_DATE);
    const second = computePriorityScore(lead, [], REFERENCE_DATE);
    const third = computePriorityScore(structuredClone(lead), [], new Date(REFERENCE_DATE));

    expect(second).toEqual(first);
    expect(third).toEqual(first);
  });
});

describe("computePriorityScore — duplicate risk", () => {
  it("a confirmed duplicate is suppressed heavily, explained, but never hidden", () => {
    const raw = rawLead({ leadId: "1", status: "new", budget: "40000" });
    const lead: Lead = { ...buildLead(raw), duplicateOf: "999" };

    const score = computePriorityScore(lead, [], REFERENCE_DATE);

    const dupEntry = score.breakdown.find((b) => b.factor === "Confirmed duplicate");
    expect(dupEntry).toBeDefined();
    expect(dupEntry?.points).toBeLessThan(0);
    expect(dupEntry?.reason).toContain("999");
  });

  it("an unconfirmed high-confidence candidate is only lightly discouraged, scaled by confidence", () => {
    const raw = rawLead({ leadId: "1", status: "new", budget: "40000" });
    const lead = buildLead(raw);
    const highConfCandidates: DuplicateCandidate[] = [
      { leadIdA: "1", leadIdB: "2", confidence: "high", matchedOn: ["phone"], evidence: "same phone" },
    ];
    const mediumConfCandidates: DuplicateCandidate[] = [
      { leadIdA: "1", leadIdB: "2", confidence: "medium", matchedOn: ["name"], evidence: "similar name" },
    ];

    const highScore = computePriorityScore(lead, highConfCandidates, REFERENCE_DATE);
    const mediumScore = computePriorityScore(lead, mediumConfCandidates, REFERENCE_DATE);
    const noneScore = computePriorityScore(lead, [], REFERENCE_DATE);

    expect(highScore.total).toBeLessThan(noneScore.total);
    expect(mediumScore.total).toBeLessThan(noneScore.total);
    expect(highScore.total).toBeLessThanOrEqual(mediumScore.total); // high confidence discouraged at least as much as medium
  });

  it("a duplicate candidate not involving this lead is ignored", () => {
    const raw = rawLead({ leadId: "1", status: "new" });
    const lead = buildLead(raw);
    const unrelated: DuplicateCandidate[] = [
      { leadIdA: "2", leadIdB: "3", confidence: "high", matchedOn: ["phone"], evidence: "n/a" },
    ];

    const score = computePriorityScore(lead, unrelated, REFERENCE_DATE);

    expect(score.breakdown.some((b) => b.factor.toLowerCase().includes("duplicate"))).toBe(false);
  });
});

describe("computePriorityScore — 14. full real-dataset smoke test", () => {
  // Hand-authored AIEnrichment for the 17 real leads STEP 6B established as
  // needing the LLM (no canned phrase match) — grounded in the actual note
  // text, used here only so this smoke test never calls Claude.
  const LLM_FIXTURES: Record<string, AIEnrichment> = {
    "7216": neutralAi({ intentCategory: "fleet_inquiry", urgency: { flag: true, reason: "Fleet purchase pending." }, dealType: "fleet_b2b", processFailureFlag: true, statusContradiction: { flag: true, explanation: "Cold status but active fleet inquiry." } }),
    "L-2753": neutralAi({ intentCategory: "missed_callback", processFailureFlag: true, statusContradiction: { flag: true, explanation: "Dead status but a scheduled callback was never made." } }),
    "4150": neutralAi({ intentCategory: "lease_replacement_deadline", urgency: { flag: true, reason: "Lease ends March 31." } }),
    "L-3103": neutralAi({ intentCategory: "relocation_urgency", urgency: { flag: true, reason: "Moving next month." }, priceSensitivity: "flexible" }),
    "LEAD5557": neutralAi({ intentCategory: "financing_recheck", urgency: { flag: true, reason: "Very motivated, recheck eligibility." } }),
    "4119": neutralAi({ intentCategory: "urgent_replacement_needed", urgency: { flag: true, reason: "Rental expires in 14 days." } }),
    "LEAD9317": neutralAi({ intentCategory: "active_interest_mismarked_dead", processFailureFlag: true, statusContradiction: { flag: true, explanation: "Dead status but test drove twice and loved it." } }),
    "L-5033": neutralAi({ intentCategory: "loyal_repeat_customer", loyaltySignal: true }),
    "2638": neutralAi({ intentCategory: "gift_purchase_flexible_budget", urgency: { flag: true, reason: "Gift planned for June." }, priceSensitivity: "flexible" }),
    "LEAD4770": neutralAi({ intentCategory: "decision_maker_identified", decisionMakerNote: "Spouse is the decision-maker; follow up with her." }),
    "4566": neutralAi({ intentCategory: "competitor_price_match_winnable", competitorMention: { name: "Rev Motors", price: 31200 } }),
    "L-5040": neutralAi({ intentCategory: "cash_buyer_deadline", urgency: { flag: true, reason: "Needs car before daughter starts college." }, statusContradiction: { flag: true, explanation: "Dead status but motivated cash buyer with a deadline." } }),
    "L-5506": neutralAi({ intentCategory: "ready_to_sign", urgency: { flag: true, reason: "Ready to sign this week." }, statusContradiction: { flag: true, explanation: "Cold status but ready to sign this week." } }),
    "LEAD2625": neutralAi({ intentCategory: "unclear" }),
    "L-1043": neutralAi({ intentCategory: "unclear" }),
    "2604": neutralAi({ intentCategory: "family_need_urgent", language: "he", noteTranslation: "Needs a 7-seat vehicle by July.", urgency: { flag: true, reason: "Needs a 7-seat vehicle by July." }, priceSensitivity: "flexible" }),
    "8668": neutralAi({ intentCategory: "tax_benefit_closing_soon", language: "he", noteTranslation: "Closing by end of month.", urgency: { flag: true, reason: "Said he'll close by end of month." }, priceSensitivity: "flexible" }),
  };

  function buildRealLead(raw: RawLeadRow): Lead {
    const canned = matchCannedPhrase(raw.salesNotes);
    const ai = canned ?? LLM_FIXTURES[raw.leadId] ?? null;
    return buildLead(raw, ai);
  }

  it("scores all 205 real leads within [0, 100], with self-consistent breakdowns", () => {
    const csvText = readFileSync(join(process.cwd(), "dealership_leads.csv"), "utf-8");
    const rawRows = parseCsv(csvText);
    expect(rawRows).toHaveLength(205);

    const leads = rawRows.map(buildRealLead);
    const duplicates = findDuplicates(leads);
    const scores = leads.map((lead) => computePriorityScore(lead, duplicates, REFERENCE_DATE));

    for (const score of scores) {
      expect(score.total).toBeGreaterThanOrEqual(0);
      expect(score.total).toBeLessThanOrEqual(100);
      expect(sumBreakdown(score)).toBe(score.total);
      expect(["high", "medium", "low"]).toContain(score.band);
    }
  });

  it("junk records always score 0/low, regardless of position in the dataset", () => {
    const csvText = readFileSync(join(process.cwd(), "dealership_leads.csv"), "utf-8");
    const leads = parseCsv(csvText).map(buildRealLead);
    const duplicates = findDuplicates(leads);

    const junkLeads = leads.filter((lead) => lead.quality.isJunk);
    expect(junkLeads.length).toBeGreaterThan(0); // sanity: STEP 4 does flag some real rows

    for (const lead of junkLeads) {
      const score = computePriorityScore(lead, duplicates, REFERENCE_DATE);
      expect(score.total).toBe(0);
      expect(score.band).toBe("low");
    }
  });

  it("the known real hidden-opportunity leads all rank in the top 15 by score", () => {
    const csvText = readFileSync(join(process.cwd(), "dealership_leads.csv"), "utf-8");
    const leads = parseCsv(csvText).map(buildRealLead);
    const duplicates = findDuplicates(leads);

    const scored = leads
      .map((lead) => ({ id: lead.id, score: computePriorityScore(lead, duplicates, REFERENCE_DATE) }))
      .sort((a, b) => b.score.total - a.score.total);

    const top15Ids = new Set(scored.slice(0, 15).map((s) => s.id));

    // The clearest "hidden opportunity" / urgent leads identified during the
    // original dataset audit — fleet inquiry, dropped callback, mismarked
    // dead-but-active lead, ready-to-sign-this-week.
    for (const id of ["7216", "L-2753", "LEAD9317", "L-5506"]) {
      expect(top15Ids.has(id), `expected ${id} in the top 15`).toBe(true);
    }
  });

  it("known negative-outcome leads (not interested / lost to competitor) never rank high", () => {
    const csvText = readFileSync(join(process.cwd(), "dealership_leads.csv"), "utf-8");
    const leads = parseCsv(csvText).map(buildRealLead);
    const duplicates = findDuplicates(leads);

    for (const lead of leads) {
      if (lead.ai && ["not_interested", "lost_to_competitor"].includes(lead.ai.intentCategory)) {
        const score = computePriorityScore(lead, duplicates, REFERENCE_DATE);
        expect(score.band).not.toBe("high");
      }
    }
  });
});
