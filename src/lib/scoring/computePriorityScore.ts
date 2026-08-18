import type { DuplicateCandidate, Lead, PriorityScore } from "@/types/domain";

/**
 * Computes an explainable, additive operational priority score for a lead.
 *
 * This is an OPERATIONAL PRIORITY score — "what deserves attention next" —
 * not a probability of conversion. There are no labeled outcomes anywhere
 * in this dataset to train or validate a conversion model against, so this
 * is deliberately a transparent, hand-weighted rule system instead: every
 * point is traceable to a specific, named factor in `breakdown`, and the
 * displayed `total` is always exactly the sum of those points (clamped to
 * 0–100, with the clamp itself shown as a breakdown entry when it fires).
 *
 * Purely deterministic: no AI calls, no randomness, no external state.
 * Same input -> same output, always.
 *
 * @param duplicateCandidates the full candidate list from findDuplicates()
 *   (STEP 5) — this function only reads the entries involving `lead.id`.
 *   Passing [] (the default) is fine when duplicate context isn't
 *   available yet; duplicate detection itself is not modified or re-run
 *   here.
 * @param referenceDate anchor for "days since last activity" — defaults
 *   to the current time; tests pass a fixed date so results stay
 *   deterministic and repeatable.
 */
export function computePriorityScore(
  lead: Lead,
  duplicateCandidates: DuplicateCandidate[] = [],
  referenceDate: Date = new Date(),
): PriorityScore {
  // Junk/test records are never a sales opportunity, regardless of what
  // any individual signal below might suggest (STEP 7 requirement #7).
  // Still fully explainable, and the lead itself is never touched — this
  // only affects the *score* we compute for it.
  if (lead.quality.isJunk) {
    return {
      total: JUNK_SCORE_CEILING,
      band: "low",
      breakdown: [
        {
          factor: "Flagged as junk/test record",
          points: JUNK_SCORE_CEILING,
          reason: lead.quality.junkReason ?? "This record was flagged as junk/test data.",
        },
      ],
    };
  }

  const breakdown: PriorityScore["breakdown"] = [
    ...scoreAiSignals(lead),
    ...scoreDealSignals(lead),
    ...scoreContactability(lead),
    ...scoreStatus(lead),
    ...scoreStaleness(lead, referenceDate),
    ...scoreDuplicateRisk(lead, duplicateCandidates),
  ];

  const rawTotal = sumPoints(breakdown);
  const clampedTotal = clamp(rawTotal, 0, 100);
  if (clampedTotal !== rawTotal) {
    breakdown.push({
      factor: clampedTotal > rawTotal ? "Score floor applied" : "Score ceiling applied",
      points: clampedTotal - rawTotal,
      reason: `Raw score of ${rawTotal} was clamped to the 0–100 scale.`,
    });
  }

  return {
    total: clampedTotal,
    band: bandFor(clampedTotal),
    breakdown,
  };
}

// ---------------------------------------------------------------------------
// Weight table
// ---------------------------------------------------------------------------
//
// Starting point is 0 (fully evidence-driven — nothing is assumed about a
// lead before its signals are examined). Weights below were seeded from
// the product specification's original scoring proposal (urgency / status
// contradiction / fleet deal / staleness / price flexibility / loyalty /
// budget as the named factors) and then calibrated against the real
// dataset (see STEP 7 report for the resulting distribution and why each
// number was chosen — this is not an arbitrary table).
//
// Two directions are deliberately NON-obvious and documented inline where
// applied: process-failure and staleness both score POSITIVE, not
// negative — both represent a currently-recoverable opportunity the
// dealership already has context on ("hidden opportunity"), not a lost
// cause. Missing information (no contact info, no budget stated) is never
// penalized — see scoreContactability/scoreDealSignals.

const SCORE_WEIGHTS = {
  // --- AI-derived signals (only applied when lead.ai is populated) ---
  urgencyFlag: 30,
  statusContradiction: 25,
  processFailure: 20,
  fleetDeal: 20,
  competitorNamed: 15,
  loyaltySignal: 10,
  priceFlexible: 10,
  priceTight: -5,
  negativeIntent: -20, // "not_interested" / "lost_to_competitor" / "negative_sales_experience"
  unreachableDisconnected: -10,

  // --- Deterministic deal/contact signals ---
  hasConcreteBudget: 5,
  // Real dataset's budget quartiles: 25th=$28,000, median=$38,000,
  // 75th=$45,000 (of the 174/205 rows with a parseable figure) — so
  // $45,000 marks the top quartile, a defensible "this is a bigger deal"
  // cutoff rather than an arbitrary round number.
  highBudgetThreshold: 45000,
  highBudgetBonus: 5,
  hasTradeIn: 5,
  specificVehicleModel: 5,
  hasUsableContactInfo: 5,

  // --- Status (deterministic, canonical status only) ---
  statusDead: -15,

  // --- Staleness (deterministic, capped) ---
  // Calibrated against the real dataset's actual spread, not a guess: of
  // the leads with an unambiguous (ISO-format) date, days-since-last-
  // activity ranges ~20-584 days with a median of 336 — this is a static
  // snapshot, not a live feed, so "recent" and "old" both mean something
  // different here than in a production system. A 1-point-per-7-days rate
  // (this module's first calibration pass) saturated the +15 cap for
  // nearly every lead past ~3.5 months, which is most of the dataset —
  // collapsing a real 20-to-584-day spread into a near-constant bonus.
  // 1-point-per-30-days spreads the bonus across the actual observed
  // range (cap reached at 450 days, near the high end) instead.
  staleDaysPerPoint: 30,
  staleCap: 15,

  // --- Duplicate risk (deterministic, from STEP 5 output) ---
  confirmedDuplicate: -40,
  duplicateCandidateHigh: -15,
  duplicateCandidateMedium: -8,
} as const;

/** Junk records are still fully explainable, just pinned near the floor rather than left to compete with real opportunities. */
const JUNK_SCORE_CEILING = 0;

const BAND_THRESHOLDS = { high: 60, medium: 30 } as const;

// ---------------------------------------------------------------------------
// AI-derived signals
// ---------------------------------------------------------------------------
//
// intentCategory is a free-form string — arbitrary LLM output for the ~17
// leads that needed real interpretation, but an exact, known vocabulary of
// ~20 values for canned-phrase leads (STEP 6B). Only that known vocabulary
// is pattern-matched here for negative-intent scoring; arbitrary
// LLM-authored categories are NOT text-matched (too unreliable to guess
// at), so positive buying-intent instead comes from the strongly-typed
// fields below (urgency, dealType, competitorMention, loyaltySignal),
// which are meaningful regardless of which path produced them.

const NEGATIVE_CANNED_INTENT_CATEGORIES = new Set([
  "not_interested",
  "lost_to_competitor",
  "negative_sales_experience",
]);

function scoreAiSignals(lead: Lead): PriorityScore["breakdown"] {
  const ai = lead.ai;
  if (!ai) {
    return [];
  }

  const breakdown: PriorityScore["breakdown"] = [];

  if (ai.urgency.flag) {
    breakdown.push({
      factor: "Urgency signal",
      points: SCORE_WEIGHTS.urgencyFlag,
      reason: ai.urgency.reason ?? "The note describes a time-sensitive deadline.",
    });
  }

  // Process failure and status contradiction score POSITIVE: both mean
  // the dealership already has a live, currently-open opportunity that
  // was mishandled or is being under-tracked by its own status — the
  // "hidden opportunity" pattern this whole project was built to surface
  // (e.g. a lead marked "dead" whose note says nobody ever called back).
  // Neither is evidence the customer is a worse prospect than the record
  // suggests; if anything, both mean the opposite.
  if (ai.processFailureFlag) {
    breakdown.push({
      factor: "Dealership process failure (hidden opportunity)",
      points: SCORE_WEIGHTS.processFailure,
      reason: "The note indicates the dealership dropped the ball, not that the customer lost interest.",
    });
  }

  if (ai.statusContradiction.flag) {
    breakdown.push({
      factor: "Status contradicts the note (hidden opportunity)",
      points: SCORE_WEIGHTS.statusContradiction,
      reason: ai.statusContradiction.explanation ?? "The note suggests this lead is more active than its status implies.",
    });
  }

  if (ai.dealType === "fleet_b2b") {
    breakdown.push({
      factor: "Fleet/B2B deal",
      points: SCORE_WEIGHTS.fleetDeal,
      reason: "This looks like a multi-unit or business purchase, not a single retail sale.",
    });
  }

  if (ai.competitorMention !== null) {
    breakdown.push({
      factor: "Named competitor mention",
      points: SCORE_WEIGHTS.competitorNamed,
      reason: ai.competitorMention.name
        ? `Customer referenced a specific competitor (${ai.competitorMention.name}) — a concrete, winnable comparison.`
        : "Customer referenced a specific competitor offer — a concrete, winnable comparison.",
    });
  }

  if (ai.loyaltySignal) {
    breakdown.push({
      factor: "Repeat/loyal customer",
      points: SCORE_WEIGHTS.loyaltySignal,
      reason: "The note indicates this customer has bought from this dealership before.",
    });
  }

  if (ai.priceSensitivity === "flexible") {
    breakdown.push({
      factor: "Price-flexible",
      points: SCORE_WEIGHTS.priceFlexible,
      reason: "Customer indicated low price sensitivity.",
    });
  } else if (ai.priceSensitivity === "tight") {
    breakdown.push({
      factor: "Price objection",
      points: SCORE_WEIGHTS.priceTight,
      reason: "Customer indicated the price/budget is a sticking point.",
    });
  }

  if (NEGATIVE_CANNED_INTENT_CATEGORIES.has(ai.intentCategory)) {
    breakdown.push({
      factor: "Customer stated a negative outcome",
      points: SCORE_WEIGHTS.negativeIntent,
      reason: ai.rationale,
    });
  }

  if (ai.intentCategory === "unreachable_number_disconnected") {
    breakdown.push({
      factor: "Phone number confirmed disconnected",
      points: SCORE_WEIGHTS.unreachableDisconnected,
      reason: "A prior contact attempt confirmed this number is no longer in service.",
    });
  }

  return breakdown;
}

// ---------------------------------------------------------------------------
// Deterministic deal signals
// ---------------------------------------------------------------------------
//
// A concrete budget or trade-in being ABSENT is never penalized — it just
// means no bonus is added, per the "missing information is not a negative
// signal" principle (STEP 7 requirement #6).

function scoreDealSignals(lead: Lead): PriorityScore["breakdown"] {
  const breakdown: PriorityScore["breakdown"] = [];
  const { deal } = lead;

  if (deal.budgetAmount !== null) {
    breakdown.push({
      factor: "Concrete budget stated",
      points: SCORE_WEIGHTS.hasConcreteBudget,
      reason: `Budget of ${deal.budgetAmount} recorded (${deal.budgetType ?? "unspecified"}).`,
    });

    if (deal.budgetAmount >= SCORE_WEIGHTS.highBudgetThreshold) {
      breakdown.push({
        factor: "Above-average deal size",
        points: SCORE_WEIGHTS.highBudgetBonus,
        reason: `Budget of ${deal.budgetAmount} is in the top quartile of budgets in this dataset.`,
      });
    }
  }

  if (deal.hasTradeIn) {
    breakdown.push({
      factor: "Has a trade-in vehicle",
      points: SCORE_WEIGHTS.hasTradeIn,
      reason: deal.tradeInDescription
        ? `Trade-in on file: ${deal.tradeInDescription}.`
        : "Customer confirmed a trade-in vehicle.",
    });
  }

  if (deal.vehicleInterestType === "specific_model") {
    breakdown.push({
      factor: "Specific vehicle interest",
      points: SCORE_WEIGHTS.specificVehicleModel,
      reason: "Customer named a specific make/model rather than a general category.",
    });
  }

  return breakdown;
}

// ---------------------------------------------------------------------------
// Contactability
// ---------------------------------------------------------------------------
//
// Missing contact info gets NO bonus (not a penalty) — a lead you can't
// currently reach shouldn't outrank an equally-good lead you can act on
// right now, but it also shouldn't be punished for a data gap (see the
// real "L-1044" lead: a legitimate customer missing both phone and email).

function scoreContactability(lead: Lead): PriorityScore["breakdown"] {
  if (lead.quality.missingContactInfo) {
    return [];
  }

  return [
    {
      factor: "Has usable contact information",
      points: SCORE_WEIGHTS.hasUsableContactInfo,
      reason: "At least one valid phone number or email address is on file.",
    },
  ];
}

// ---------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------
//
// Only "dead" is treated as a negative signal — it's the one canonical
// status that represents a closed/lost outcome (STEP 7 requirement #9).
// "cold"/"no_answer" are unresponsive but still open; penalizing them
// would contradict the whole point of surfacing neglected leads via
// staleness below. "unknown" (blank/"???" in the source data) is a data
// gap, not a customer signal, so it is never penalized either.
//
// A status-contradiction flag (scored above) means the AI found evidence
// this "dead" status may be wrong — in that case the dead penalty is
// skipped entirely rather than stacked against the contradiction bonus,
// since applying both at once would just muddy one clear signal into two
// conflicting ones.

function scoreStatus(lead: Lead): PriorityScore["breakdown"] {
  if (lead.status !== "dead") {
    return [];
  }
  if (lead.ai?.statusContradiction.flag) {
    return [];
  }

  return [
    {
      factor: "Status is dead",
      points: SCORE_WEIGHTS.statusDead,
      reason: "This lead's canonical status is dead with no contradicting evidence in the notes.",
    },
  ];
}

// ---------------------------------------------------------------------------
// Staleness
// ---------------------------------------------------------------------------
//
// Scores POSITIVE, not negative: this is an OPERATIONAL priority score —
// "what needs attention next" — and a lead that has sat untouched the
// longest is exactly what a manager should be nudged to look at, not
// something to bury further. Capped so a lead that's been stale for a
// year doesn't dominate the score. Excluded for "dead" leads (nothing to
// re-surface) but included for every other status, "cold" especially —
// several of the real dataset's clearest hidden opportunities (e.g. a
// fleet inquiry sitting under status "COLD") are exactly this pattern.

function scoreStaleness(lead: Lead, referenceDate: Date): PriorityScore["breakdown"] {
  if (lead.status === "dead") {
    return [];
  }

  const lastActivityIso = lead.lastContact.parsed ?? lead.createdAt.parsed;
  if (!lastActivityIso) {
    return [];
  }

  const daysSince = daysBetween(new Date(lastActivityIso), referenceDate);
  if (daysSince <= 0) {
    return [];
  }

  const points = Math.min(
    SCORE_WEIGHTS.staleCap,
    Math.floor(daysSince / SCORE_WEIGHTS.staleDaysPerPoint),
  );
  if (points <= 0) {
    return [];
  }

  return [
    {
      factor: "Stale — neglected lead",
      points,
      reason: `${daysSince} day(s) since the last recorded activity (${lead.lastContact.parsed ? "last_contact" : "date_created, never contacted"}).`,
    },
  ];
}

// ---------------------------------------------------------------------------
// Duplicate risk
// ---------------------------------------------------------------------------
//
// A confirmed duplicate (a human already decided this record is the same
// customer as another) is suppressed heavily — acting on it as a separate
// opportunity would double-work the same customer. An unconfirmed
// candidate is only lightly discouraged, scaled by match confidence: it's
// real uncertainty, not a decided fact, so it must not be able to bury a
// genuinely good lead over a maybe. Duplicate detection itself (STEP 5)
// is not changed here — this only reads its output.

function scoreDuplicateRisk(
  lead: Lead,
  duplicateCandidates: DuplicateCandidate[],
): PriorityScore["breakdown"] {
  if (lead.duplicateOf) {
    return [
      {
        factor: "Confirmed duplicate",
        points: SCORE_WEIGHTS.confirmedDuplicate,
        reason: `Confirmed as a duplicate of lead ${lead.duplicateOf} — review the canonical record instead.`,
      },
    ];
  }

  const candidate = duplicateCandidates.find(
    (c) => c.leadIdA === lead.id || c.leadIdB === lead.id,
  );
  if (!candidate) {
    return [];
  }

  const otherId = candidate.leadIdA === lead.id ? candidate.leadIdB : candidate.leadIdA;
  const points =
    candidate.confidence === "high"
      ? SCORE_WEIGHTS.duplicateCandidateHigh
      : SCORE_WEIGHTS.duplicateCandidateMedium;

  return [
    {
      factor: "Possible duplicate (unconfirmed)",
      points,
      reason: `Possible duplicate of lead ${otherId} (${candidate.confidence} confidence, matched on ${candidate.matchedOn.join("/")}) — verify before treating as a separate opportunity.`,
    },
  ];
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function sumPoints(breakdown: PriorityScore["breakdown"]): number {
  return breakdown.reduce((sum, entry) => sum + entry.points, 0);
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function bandFor(total: number): PriorityScore["band"] {
  if (total >= BAND_THRESHOLDS.high) return "high";
  if (total >= BAND_THRESHOLDS.medium) return "medium";
  return "low";
}

function daysBetween(from: Date, to: Date): number {
  const msPerDay = 24 * 60 * 60 * 1000;
  return Math.floor((to.getTime() - from.getTime()) / msPerDay);
}
