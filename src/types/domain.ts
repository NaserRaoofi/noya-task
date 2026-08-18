/**
 * Domain model for the AI Sales Command Center pipeline.
 *
 * Describes the shape of data as it moves through the (not yet implemented)
 * processing pipeline:
 *
 *   RawLeadRow -> normalization -> quality checks -> duplicate matching
 *   -> AI enrichment -> priority scoring -> Lead
 *
 * Field names and shapes are grounded in the dealership_leads.csv audit and
 * the product specification. No business logic lives in this file — it is
 * the shared contract the pipeline modules under src/lib/ will implement
 * against in later steps.
 */

/** One row exactly as parsed from dealership_leads.csv, before any normalization. */
export interface RawLeadRow {
  leadId: string;
  dateCreated: string;
  fullName: string;
  phone: string;
  email: string;
  source: string;
  vehicleInterest: string;
  budget: string;
  tradeIn: string;
  status: string;
  lastContact: string;
  salesNotes: string;
}

/** A date field normalized from one of the CSV's mixed formats (ISO, DD-MM, MM/DD, or relative text like "last week"). */
export interface NormalizedDate {
  raw: string;
  /** ISO 8601 date string once parsed, or null if unparseable. */
  parsed: string | null;
  confidence: "high" | "ambiguous" | "unparseable";
}

/** Contact fields normalized from the CSV's mixed phone/email formats. */
export interface NormalizedContact {
  phoneE164: string | null;
  phoneValid: boolean;
  email: string | null;
  emailValid: boolean;
}

/** Vehicle/deal fields parsed from vehicle_interest, Budget, and trade_in. */
export interface NormalizedDeal {
  budgetAmount: number | null;
  budgetType: "exact" | "approx" | "ceiling" | null;
  hasTradeIn: boolean;
  tradeInDescription: string | null;
  vehicleInterestType: "specific_model" | "category" | "unknown";
}

/** Canonical status values, collapsed from the CSV's inconsistent casing and placeholders (e.g. "???", blank). */
export type StatusCanonical =
  | "new"
  | "contacted"
  | "follow_up"
  | "callback"
  | "no_answer"
  | "cold"
  | "dead"
  | "unknown";

/**
 * Semantic signals extracted from sales_notes by the LLM. Only produced for
 * notes that don't match one of the known recurring canned phrases (those
 * are handled deterministically instead).
 */
export interface AIEnrichment {
  language: "en" | "he" | "other";
  /** English gloss of the note, populated when language !== "en". */
  noteTranslation: string | null;
  intentCategory: string;
  urgency: {
    flag: boolean;
    reason: string | null;
  };
  priceSensitivity: "flexible" | "normal" | "tight" | "unknown";
  decisionMakerNote: string | null;
  dealType: "retail" | "fleet_b2b";
  competitorMention: {
    name: string | null;
    price: number | null;
  } | null;
  /** True when the note indicates the dealership dropped the ball, not that the customer lost interest. */
  processFailureFlag: boolean;
  loyaltySignal: boolean;
  /** True when the note contradicts the lead's structured status (e.g. status "dead" but note shows active interest). */
  statusContradiction: {
    flag: boolean;
    explanation: string | null;
  };
  /** Concise, human-readable justification shown alongside every AI-derived field. */
  rationale: string;
}

/**
 * An explainable, additive operational priority score.
 * This is NOT a probability of conversion — see product principles.
 */
export interface PriorityScore {
  total: number;
  band: "high" | "medium" | "low";
  breakdown: {
    factor: string;
    points: number;
    reason: string;
  }[];
}

/** Data-quality flags surfaced for transparency, never used to silently drop a record from view. */
export interface DataQualityFlags {
  isJunk: boolean;
  junkReason: string | null;
  dateConfidenceIssues: string[];
  /** True when the lead has neither a usable normalized phone number nor a usable normalized email address. Not itself a junk signal — see detectDataQuality. */
  missingContactInfo: boolean;
}

/** A fully processed lead, as shown in the dashboard and lead detail view. */
export interface Lead {
  id: string;
  raw: RawLeadRow;
  fullName: string;
  createdAt: NormalizedDate;
  lastContact: NormalizedDate;
  contact: NormalizedContact;
  /** Canonicalized source channel (e.g. "facebook", "website", "walk_in"). */
  source: string;
  status: StatusCanonical;
  deal: NormalizedDeal;
  /** Null until AI enrichment has run for this lead. */
  ai: AIEnrichment | null;
  /** Null until scoring has run for this lead. */
  priority: PriorityScore | null;
  quality: DataQualityFlags;
  /** Lead.id of a confirmed duplicate, if the manager has confirmed one. Candidates live in ProcessResult.duplicates instead. */
  duplicateOf: string | null;
}

/** A candidate pair of leads that may be the same customer. Never merged automatically — always surfaced for manual review. */
export interface DuplicateCandidate {
  leadIdA: string;
  leadIdB: string;
  confidence: "high" | "medium";
  matchedOn: ("phone" | "email" | "name")[];
  evidence: string;
}

/** The full response returned by the /api/process pipeline. */
export interface ProcessResult {
  leads: Lead[];
  duplicates: DuplicateCandidate[];
  summary: {
    totalRows: number;
    junkFiltered: number;
    duplicatePairs: number;
    contradictions: number;
    unparseableDates: number;
    malformedEmails: number;
  };
}
