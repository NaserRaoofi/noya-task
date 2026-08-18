import type { AIEnrichment } from "@/types/domain";

/**
 * Deterministic shortcut for sales_notes that are recurring, templated
 * dispatcher shorthand rather than free-form customer language. Every
 * phrase below was found in dealership_leads.csv appearing 3+ times
 * verbatim (see STEP 6B report for the full frequency table) — none are
 * one-off rules invented to fit a single row.
 *
 * A phrase is only listed here if its meaning is stable regardless of
 * which lead it's attached to (e.g. "left voicemail" always means the rep
 * left a voicemail, no matter the context). Notes that need the lead's
 * broader context to interpret correctly — competitor price quotes,
 * urgency deadlines, decision-maker context, status contradictions — are
 * deliberately NOT included here, even if they happen to be short; those
 * always go to the LLM. This module never invents semantic information:
 * every non-neutral field below is justified directly by that phrase's
 * literal wording, documented inline.
 *
 * Blank sales_notes is handled the same way, for the same reason: there is
 * definitionally nothing to interpret, so calling an LLM on empty input
 * would be pure waste. It is the single most common "pattern" in the
 * dataset (33 of 205 rows).
 */

/** Every AIEnrichment field held constant across canned matches, absent a specific reason from the phrase to say otherwise. */
const NEUTRAL_ENRICHMENT: Omit<AIEnrichment, "intentCategory" | "rationale"> = {
  language: "en",
  noteTranslation: null,
  urgency: { flag: false, reason: null },
  priceSensitivity: "unknown",
  decisionMakerNote: null,
  // None of the recurring phrases below describe a fleet/business deal —
  // that signal only shows up in the unique notes routed to the LLM.
  dealType: "retail",
  competitorMention: null,
  processFailureFlag: false,
  loyaltySignal: false,
  // None of these phrases describe the dealership dropping the ball on an
  // already-active lead (that pattern — e.g. "NOBODY CALLED" — only shows
  // up in the unique notes) or otherwise conflict with a status; that
  // determination needs more context than a template phrase provides.
  statusContradiction: { flag: false, explanation: null },
};

interface CannedPhraseRule {
  /** Matched after normalization (trim + lowercase + collapse whitespace) — see normalizePhrase. */
  phrase: string;
  intentCategory: string;
  rationale: string;
  /** Only set when the phrase itself states a price reaction. */
  priceSensitivity?: AIEnrichment["priceSensitivity"];
  /** Only set true for the one phrase that explicitly names a dealership-side (not product/price) shortcoming. */
  processFailureFlag?: boolean;
}

const CANNED_PHRASE_RULES: CannedPhraseRule[] = [
  {
    phrase: "asked about warranty",
    intentCategory: "warranty_inquiry",
    rationale: "Recurring dispatcher note: customer asked about warranty coverage.",
  },
  {
    phrase: "requested email only, no calls",
    intentCategory: "contact_preference_email_only",
    rationale: "Recurring dispatcher note: customer explicitly asked to be reached by email only.",
  },
  {
    phrase: "left voicemail",
    intentCategory: "voicemail_left",
    rationale: "Recurring dispatcher note: rep activity log — a voicemail was left for the customer.",
  },
  {
    phrase: "number disconnected",
    intentCategory: "unreachable_number_disconnected",
    rationale: "Recurring dispatcher note: the phone number on file is disconnected.",
  },
  {
    phrase: "just browsing",
    intentCategory: "low_intent_browsing",
    rationale: "Recurring dispatcher note: customer stated they are just browsing, no immediate purchase intent.",
  },
  {
    phrase: "asked for brochure",
    intentCategory: "brochure_request",
    rationale: "Recurring dispatcher note: customer asked for a brochure.",
  },
  {
    phrase: "on vacation until next month",
    intentCategory: "temporarily_unavailable",
    rationale: "Recurring dispatcher note: customer is unavailable until next month.",
  },
  {
    phrase: "went with competitor",
    intentCategory: "lost_to_competitor",
    // No specific competitor name or price is stated, so competitorMention
    // stays null — populating it would fabricate details the phrase
    // doesn't provide.
    rationale: "Recurring dispatcher note: customer purchased from a competitor instead. No competitor name or price was recorded.",
  },
  {
    phrase: "said budget is tight this year",
    intentCategory: "price_objection",
    priceSensitivity: "tight",
    rationale: "Recurring dispatcher note: customer explicitly described their budget as tight.",
  },
  {
    phrase: "no answer x3",
    intentCategory: "no_answer_repeated",
    rationale: "Recurring dispatcher note: rep activity log — three unanswered contact attempts.",
  },
  {
    phrase: "came in saturday, looked around",
    intentCategory: "showroom_visit",
    rationale: "Recurring dispatcher note: customer visited the showroom in person.",
  },
  {
    phrase: "didnt like the salesman lol",
    intentCategory: "negative_sales_experience",
    // This is the one phrase that names a dealership-side (not
    // product/price) shortcoming explicitly — the rep, not the deal.
    processFailureFlag: true,
    rationale: "Recurring dispatcher note: customer had a negative experience with the sales rep specifically — a service issue, not a product/price objection.",
  },
  {
    phrase: "wanted red color only",
    intentCategory: "specific_preference_unmet",
    rationale: "Recurring dispatcher note: customer had an inflexible color preference that wasn't available.",
  },
  {
    phrase: "not interested",
    intentCategory: "not_interested",
    rationale: "Recurring dispatcher note: customer explicitly stated they are not interested.",
  },
  {
    phrase: "asked if we do leasing",
    intentCategory: "leasing_inquiry",
    rationale: "Recurring dispatcher note: customer asked whether leasing is available.",
  },
  {
    phrase: "wife was with him",
    // Deliberately does NOT populate decisionMakerNote: the phrase only
    // states someone else was present, not that they hold decision
    // authority or who to follow up with — populating decisionMakerNote
    // from this alone would overclaim what the phrase actually supports.
    intentCategory: "spouse_present",
    rationale: "Recurring dispatcher note: customer's spouse was present during the interaction. No decision-maker guidance is stated, so none is inferred.",
  },
  {
    phrase: "spoke briefly, call back later",
    intentCategory: "callback_requested",
    // "later" is not a deadline, so urgency stays false.
    rationale: "Recurring dispatcher note: a brief conversation happened and a callback was requested, with no specific deadline given.",
  },
  {
    phrase: "price too high",
    intentCategory: "price_objection",
    priceSensitivity: "tight",
    rationale: "Recurring dispatcher note: customer directly objected that the price is too high.",
  },
  {
    phrase: "wants to compare with other dealer",
    intentCategory: "comparison_shopping",
    // No specific competitor is named, so competitorMention stays null.
    rationale: "Recurring dispatcher note: customer wants to compare with another dealer, none named.",
  },
  {
    phrase: "said will think about it",
    intentCategory: "considering",
    rationale: "Recurring dispatcher note: customer gave a noncommittal, still-deciding response.",
  },
];

function normalizePhrase(note: string): string {
  return note.trim().toLowerCase().replace(/\s+/g, " ");
}

const RULES_BY_NORMALIZED_PHRASE = new Map(
  CANNED_PHRASE_RULES.map((rule) => [normalizePhrase(rule.phrase), rule]),
);

/**
 * Returns a deterministic AIEnrichment for a recurring canned phrase or a
 * blank note, or null when the note needs semantic interpretation (i.e.
 * the LLM must be called). Never guesses: an unrecognized non-blank note
 * — including one in a language other than English, since none of the
 * canned phrases are — always returns null rather than a best-effort
 * partial match.
 */
export function matchCannedPhrase(salesNotes: string): AIEnrichment | null {
  const trimmed = salesNotes.trim();

  if (trimmed === "") {
    return {
      ...NEUTRAL_ENRICHMENT,
      intentCategory: "no_notes_available",
      rationale: "No sales notes were recorded for this lead.",
    };
  }

  const rule = RULES_BY_NORMALIZED_PHRASE.get(normalizePhrase(trimmed));
  if (!rule) {
    return null;
  }

  return {
    ...NEUTRAL_ENRICHMENT,
    intentCategory: rule.intentCategory,
    rationale: rule.rationale,
    ...(rule.priceSensitivity !== undefined ? { priceSensitivity: rule.priceSensitivity } : {}),
    ...(rule.processFailureFlag !== undefined ? { processFailureFlag: rule.processFailureFlag } : {}),
  };
}
