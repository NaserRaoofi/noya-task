import type { RawLeadRow, StatusCanonical, NormalizedDeal } from "@/types/domain";
import type { NormalizedFields } from "@/lib/normalization/normalizeLead";

/**
 * The compact, non-PII context sent to the model for one lead. Deliberately
 * excludes phone/email/full name/Lead ID — none of it helps interpret
 * sales_notes, and there's no reason to send more customer-identifying
 * data to a third-party API than the task requires. The caller (not this
 * module) is responsible for matching the response back to the right lead.
 */
export interface EnrichmentInput {
  status: StatusCanonical;
  source: string;
  vehicleInterestRaw: string;
  vehicleInterestType: NormalizedDeal["vehicleInterestType"];
  budgetAmount: number | null;
  budgetType: NormalizedDeal["budgetType"];
  hasTradeIn: boolean;
  tradeInDescription: string | null;
  createdAt: string | null;
  lastContact: string | null;
  salesNotes: string;
}

/** Builds the model's input strictly from already-normalized/raw fields — no interpretation happens here. */
export function buildEnrichmentInput(raw: RawLeadRow, normalized: NormalizedFields): EnrichmentInput {
  return {
    status: normalized.status,
    source: normalized.source,
    vehicleInterestRaw: raw.vehicleInterest,
    vehicleInterestType: normalized.deal.vehicleInterestType,
    budgetAmount: normalized.deal.budgetAmount,
    budgetType: normalized.deal.budgetType,
    hasTradeIn: normalized.deal.hasTradeIn,
    tradeInDescription: normalized.deal.tradeInDescription,
    createdAt: normalized.createdAt.parsed,
    lastContact: normalized.lastContact.parsed,
    salesNotes: raw.salesNotes,
  };
}

const SYSTEM_PROMPT = `You are the semantic enrichment layer of a dealership sales command center.

Your ONLY job is to interpret the free-text sales_notes for one car sales lead, using the structured context provided alongside it. You are not a business-rules engine: normalization, validation, duplicate detection, and priority scoring are all handled elsewhere by deterministic code, not by you.

Analyze the lead for:
- customer intent (what they actually want, in a short category label)
- urgency (an explicit deadline or time pressure — not general interest)
- price sensitivity
- decision-maker signals (e.g. a note indicating someone other than the lead decides)
- competitor mentions (a named competitor and/or a price they quoted)
- process failure (the DEALERSHIP dropped the ball — a missed callback, an unanswered request — as opposed to the customer simply losing interest)
- loyalty signals (repeat-customer mentions)
- a concise rationale for your assessment, which may include a brief recommended next action for the sales rep

STRICT RULES — follow all of these:
1. Use ONLY evidence present in the supplied lead data (status, source, deal info, dates, and sales_notes). Do not use outside knowledge about dealerships, this customer, or general sales tactics.
2. If the evidence for a field is missing or unclear, return the schema's neutral/unknown value for that field (e.g. false, null, or "unknown") rather than guessing.
3. Do not infer personal information (e.g. someone's identity, health, finances) beyond what the note explicitly states.
4. Do not fabricate a competitor — only populate competitorMention if a competitor is actually named or clearly referenced in sales_notes.
5. Do not fabricate urgency — only set urgency.flag to true if the note describes a real deadline or time constraint, not general interest or enthusiasm.
6. Do not fabricate or adjust budget figures — budget is provided to you already normalized; never invent a number that isn't in the input or explicitly stated in sales_notes.
7. Do not change or reinterpret the lead's status. It is provided for context only. statusContradiction is for flagging when sales_notes conflicts with that status — it never overrides the status itself.
8. Do not attempt duplicate detection, deterministic field normalization, or priority scoring — those are out of scope for you entirely.
9. Language: analyze the note in whatever language it is written in. If it is not in English, set "language" accordingly and provide a faithful English translation in "noteTranslation". If the note is already in English, set "noteTranslation" to null — do not produce an unnecessary self-translation. Never alter the meaning of the customer's original words.
10. If sales_notes is empty or contains no usable signal, return neutral/unknown values across the board rather than inventing content.

Respond only with the structured output matching the required schema. Do not include any text outside that structure.`;

function formatValue(value: unknown): string {
  if (value === null || value === undefined) {
    return "null";
  }
  return typeof value === "string" ? value : JSON.stringify(value);
}

/** Renders the compact input as a small, unambiguous key: value block rather than free prose. */
function formatUserMessage(input: EnrichmentInput): string {
  const lines = [
    `status: ${formatValue(input.status)}`,
    `source: ${formatValue(input.source)}`,
    `vehicle_interest (as entered): ${formatValue(input.vehicleInterestRaw)}`,
    `vehicle_interest_type: ${formatValue(input.vehicleInterestType)}`,
    `budget_amount: ${formatValue(input.budgetAmount)}`,
    `budget_type: ${formatValue(input.budgetType)}`,
    `has_trade_in: ${formatValue(input.hasTradeIn)}`,
    `trade_in_description: ${formatValue(input.tradeInDescription)}`,
    `date_created: ${formatValue(input.createdAt)}`,
    `last_contact: ${formatValue(input.lastContact)}`,
    `sales_notes: ${formatValue(input.salesNotes || "(empty)")}`,
  ];

  return `Lead context:\n${lines.join("\n")}\n\nAnalyze this lead's sales_notes and produce the structured enrichment.`;
}

export interface EnrichmentPrompt {
  system: string;
  userMessage: string;
}

export function buildEnrichmentPrompt(input: EnrichmentInput): EnrichmentPrompt {
  return {
    system: SYSTEM_PROMPT,
    userMessage: formatUserMessage(input),
  };
}
