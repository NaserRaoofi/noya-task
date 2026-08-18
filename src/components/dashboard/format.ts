import type { AIEnrichment, Lead, NormalizedContact, NormalizedDate, NormalizedDeal, PriorityScore } from "@/types/domain";

/** Neutral placeholder for any null/missing/empty value — never fabricate a substitute. */
export const PLACEHOLDER = "—";

export function orPlaceholder(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return PLACEHOLDER;
  if (typeof value === "string" && value.trim() === "") return PLACEHOLDER;
  return String(value);
}

/** One-line contact string: prefers a valid phone, falls back to a valid email, else a placeholder. Never fabricates a channel that isn't actually valid. */
export function formatContact(contact: NormalizedContact): string {
  if (contact.phoneValid && contact.phoneE164) return contact.phoneE164;
  if (contact.emailValid && contact.email) return contact.email;
  return PLACEHOLDER;
}

/** Formats an ISO (YYYY-MM-DD) date string for display; falls back to the raw value or a placeholder when unparseable. */
export function formatDate(date: NormalizedDate): string {
  if (date.parsed) {
    const parsed = new Date(`${date.parsed}T00:00:00Z`);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" });
    }
  }
  return orPlaceholder(date.raw);
}

export function formatStatusLabel(status: string): string {
  return status
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function formatSourceLabel(source: string): string {
  return formatStatusLabel(source);
}

export const BAND_LABEL: Record<PriorityScore["band"], string> = {
  high: "High",
  medium: "Medium",
  low: "Low",
};

/**
 * Priority-band visual tokens, from the dataviz skill's fixed status
 * palette (never themed): high -> critical, medium -> warning. "Low" is
 * deliberately NOT mapped to the palette's "good" status — a low priority
 * score means "not urgent right now," not "this is a good lead," so it
 * gets a neutral muted treatment instead of a positive-looking one.
 * Rendered as a tinted background + text (not colored text on a colored
 * fill) to keep contrast solid regardless of the underlying status hue.
 */
export const BAND_STYLES: Record<PriorityScore["band"], { dot: string; text: string; bg: string }> = {
  high: { dot: "bg-[#d03b3b]", text: "text-[#9a2c2c]", bg: "bg-[#d03b3b]/10" },
  medium: { dot: "bg-[#c98500]", text: "text-[#8a5c00]", bg: "bg-[#fab219]/15" },
  low: { dot: "bg-neutral-400", text: "text-neutral-600", bg: "bg-neutral-100" },
};

/** The single most impactful (highest-point) named factor behind a score, for a one-line "why" — skips the clamp bookkeeping entries, which aren't a business signal. */
export function topBreakdownReason(priority: PriorityScore): string | null {
  const meaningful = priority.breakdown.filter((entry) => !entry.factor.startsWith("Score"));
  if (meaningful.length === 0) return null;
  const top = [...meaningful].sort((a, b) => b.points - a.points)[0];
  return `${top.factor}${top.reason ? ` — ${top.reason}` : ""}`;
}

export function formatYesNo(value: boolean): string {
  return value ? "Yes" : "No";
}

/** Formats a normalized budget amount as currency; never invents a figure that wasn't already parsed. */
export function formatBudget(amount: number | null): string {
  if (amount === null) return PLACEHOLDER;
  return `$${amount.toLocaleString("en-US")}`;
}

const BUDGET_TYPE_LABEL: Record<NonNullable<NormalizedDeal["budgetType"]>, string> = {
  exact: "Exact",
  approx: "Approximate",
  ceiling: "Ceiling (under this amount)",
};

export function formatBudgetType(type: NormalizedDeal["budgetType"]): string {
  return type === null ? PLACEHOLDER : BUDGET_TYPE_LABEL[type];
}

export function formatTradeIn(deal: NormalizedDeal): string {
  if (!deal.hasTradeIn) return "No";
  return deal.tradeInDescription ? `Yes — ${deal.tradeInDescription}` : "Yes (no description given)";
}

const PRICE_SENSITIVITY_LABEL: Record<AIEnrichment["priceSensitivity"], string> = {
  flexible: "Flexible",
  normal: "Normal",
  tight: "Tight",
  unknown: "Unknown",
};

export function formatPriceSensitivity(value: AIEnrichment["priceSensitivity"]): string {
  return PRICE_SENSITIVITY_LABEL[value];
}

export function formatDealType(value: AIEnrichment["dealType"]): string {
  return value === "fleet_b2b" ? "Fleet / B2B" : "Retail";
}

const LANGUAGE_LABEL: Record<AIEnrichment["language"], string> = { en: "English", he: "Hebrew", other: "Other" };

export function formatLanguage(value: AIEnrichment["language"]): string {
  return LANGUAGE_LABEL[value];
}

export function hasAnyDataQualityIssue(lead: Lead): boolean {
  return (
    lead.quality.isJunk ||
    lead.quality.missingContactInfo ||
    lead.quality.dateConfidenceIssues.length > 0 ||
    (lead.contact.email !== null && !lead.contact.emailValid)
  );
}
