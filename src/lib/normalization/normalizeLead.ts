import type {
  RawLeadRow,
  NormalizedDate,
  NormalizedContact,
  NormalizedDeal,
  StatusCanonical,
} from "@/types/domain";

export interface NormalizedFields {
  createdAt: NormalizedDate;
  lastContact: NormalizedDate;
  contact: NormalizedContact;
  deal: NormalizedDeal;
  status: StatusCanonical;
  source: string;
}

/**
 * Normalizes a single raw CSV row into its typed, canonical fields:
 * dates (mixed ISO / DD-MM / MM/DD formats), phone/email, budget,
 * trade-in, source, and status.
 *
 * Purely deterministic — no AI, no fuzzy matching, no junk/duplicate
 * detection, no inference from sales_notes. Every raw value is preserved
 * unchanged on RawLeadRow (the caller's Lead.raw); this function only adds
 * a normalized interpretation alongside it, and never fabricates a value
 * it isn't confident about.
 *
 * @param referenceDate anchor for resolving relative date text like
 *   "last week". Defaults to the current time; tests pass a fixed date so
 *   results stay deterministic.
 */
export function normalizeLead(raw: RawLeadRow, referenceDate: Date = new Date()): NormalizedFields {
  const contactPhone = normalizePhone(raw.phone);
  const contactEmail = normalizeEmail(raw.email);
  const budget = normalizeBudget(raw.budget);
  const tradeIn = normalizeTradeIn(raw.tradeIn);

  return {
    createdAt: normalizeDate(raw.dateCreated, referenceDate),
    lastContact: normalizeDate(raw.lastContact, referenceDate),
    contact: {
      phoneE164: contactPhone.phoneE164,
      phoneValid: contactPhone.phoneValid,
      email: contactEmail.email,
      emailValid: contactEmail.emailValid,
    },
    deal: {
      budgetAmount: budget.budgetAmount,
      budgetType: budget.budgetType,
      hasTradeIn: tradeIn.hasTradeIn,
      tradeInDescription: tradeIn.tradeInDescription,
      vehicleInterestType: classifyVehicleInterest(raw.vehicleInterest),
    },
    status: normalizeStatus(raw.status),
    source: normalizeSource(raw.source),
  };
}

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------
//
// The CSV mixes three formats plus relative text, confirmed against the real
// dataset: "YYYY-MM-DD" (ISO, unambiguous), "DD-MM-YYYY" (dash, day-first —
// proven by rows where the first component exceeds 12), "MM/DD/YYYY" (slash,
// month-first — proven by rows where the second component exceeds 12), and
// the literal string "last week".

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DASH_DATE = /^(\d{2})-(\d{2})-(\d{4})$/; // DD-MM-YYYY
const SLASH_DATE = /^(\d{2})\/(\d{2})\/(\d{4})$/; // MM/DD/YYYY
const RELATIVE_LAST_WEEK = /^last week$/i;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** Builds an ISO date string, rejecting calendar-invalid input (e.g. day 30 in February) instead of letting it silently roll over. */
function toIsoDateString(year: number, month1To12: number, day: number): string | null {
  const date = new Date(Date.UTC(year, month1To12 - 1, day));
  const isValid =
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month1To12 - 1 &&
    date.getUTCDate() === day;
  return isValid ? date.toISOString().slice(0, 10) : null;
}

/**
 * Normalizes one date-like cell (date_created or last_contact).
 *
 * Never fabricates a date it can't interpret — unparseable/empty input
 * yields `parsed: null`. Dash/slash dates are only "high" confidence when
 * the day component exceeds 12 (the only case where the reading is
 * mathematically forced); otherwise they're marked "ambiguous" even though
 * a single fixed rule is applied, because the row alone can't prove it.
 */
export function normalizeDate(raw: string, referenceDate: Date): NormalizedDate {
  const trimmed = raw.trim();

  if (trimmed === "") {
    return { raw, parsed: null, confidence: "unparseable" };
  }

  const isoMatch = ISO_DATE.exec(trimmed);
  if (isoMatch) {
    const [, y, m, d] = isoMatch;
    const parsed = toIsoDateString(Number(y), Number(m), Number(d));
    return parsed
      ? { raw, parsed, confidence: "high" }
      : { raw, parsed: null, confidence: "unparseable" };
  }

  const dashMatch = DASH_DATE.exec(trimmed);
  if (dashMatch) {
    const [, dd, mm, yyyy] = dashMatch;
    const day = Number(dd);
    const parsed = toIsoDateString(Number(yyyy), Number(mm), day);
    if (!parsed) {
      return { raw, parsed: null, confidence: "unparseable" };
    }
    return { raw, parsed, confidence: day > 12 ? "high" : "ambiguous" };
  }

  const slashMatch = SLASH_DATE.exec(trimmed);
  if (slashMatch) {
    const [, mm, dd, yyyy] = slashMatch;
    const day = Number(dd);
    const parsed = toIsoDateString(Number(yyyy), Number(mm), day);
    if (!parsed) {
      return { raw, parsed: null, confidence: "unparseable" };
    }
    return { raw, parsed, confidence: day > 12 ? "high" : "ambiguous" };
  }

  if (RELATIVE_LAST_WEEK.test(trimmed)) {
    const resolved = new Date(referenceDate.getTime() - 7 * MS_PER_DAY);
    // Relative expressions are inherently approximate — never treated as precise.
    return { raw, parsed: resolved.toISOString().slice(0, 10), confidence: "ambiguous" };
  }

  return { raw, parsed: null, confidence: "unparseable" };
}

// ---------------------------------------------------------------------------
// Phone
// ---------------------------------------------------------------------------
//
// Confirmed shapes in the dataset: "+972-XX-XXXXXXX" (Israeli intl),
// "0XX-XXX-XXXX" (Israeli local), "+1 XXX XXX XXXX" (US intl),
// "(XXX) XXX-XXXX" / "XXX-XXX-XXXX" / 10 raw digits (US), plus outright
// garbage ("555", "1234567") that must stay invalid rather than being
// coerced into a fake-looking E.164 number.

export interface NormalizedPhone {
  phoneE164: string | null;
  phoneValid: boolean;
}

export function normalizePhone(raw: string): NormalizedPhone {
  const trimmed = raw.trim();
  if (trimmed === "") {
    return { phoneE164: null, phoneValid: false };
  }

  const hasLeadingPlus = trimmed.startsWith("+");
  const digits = trimmed.replace(/\D/g, "");

  if (hasLeadingPlus && digits.startsWith("972")) {
    const national = digits.slice(3);
    return national.length === 9
      ? { phoneE164: `+972${national}`, phoneValid: true }
      : { phoneE164: null, phoneValid: false };
  }

  if (hasLeadingPlus && digits.startsWith("1")) {
    const national = digits.slice(1);
    return national.length === 10
      ? { phoneE164: `+1${national}`, phoneValid: true }
      : { phoneE164: null, phoneValid: false };
  }

  // An explicit "+<country>" we don't specifically recognize: don't guess.
  if (hasLeadingPlus) {
    return { phoneE164: null, phoneValid: false };
  }

  // Israeli local format: leading 0 + 9-digit national number.
  if (digits.startsWith("0") && digits.length === 10) {
    return { phoneE164: `+972${digits.slice(1)}`, phoneValid: true };
  }

  // US national number, any of the observed unformatted/formatted shapes.
  if (digits.length === 10) {
    return { phoneE164: `+1${digits}`, phoneValid: true };
  }

  // Too short/too long/ambiguous — e.g. "555", "1234567". Never fabricate.
  return { phoneE164: null, phoneValid: false };
}

// ---------------------------------------------------------------------------
// Email
// ---------------------------------------------------------------------------

export interface NormalizedEmail {
  email: string | null;
  emailValid: boolean;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Trims and lowercases the address, and flags syntactic validity only.
 * Placeholder/test-looking addresses (e.g. "test@test.com") are still
 * syntactically valid emails — deciding they're junk is the quality
 * stage's job, not this one's.
 */
export function normalizeEmail(raw: string): NormalizedEmail {
  const trimmed = raw.trim();
  if (trimmed === "") {
    return { email: null, emailValid: false };
  }

  const normalized = trimmed.toLowerCase();
  return { email: normalized, emailValid: EMAIL_PATTERN.test(normalized) };
}

// ---------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------
//
// Collapses the CSV's inconsistent casing/whitespace ("COLD", "Cold ",
// "cold") into StatusCanonical. Unrecognized values — including the "???"
// placeholder and blank cells — map to "unknown" rather than being guessed
// at from sales_notes, which belongs to a later (AI) stage entirely.

const STATUS_MAP: Record<string, StatusCanonical> = {
  new: "new",
  contacted: "contacted",
  "follow up": "follow_up",
  callback: "callback",
  "no answer": "no_answer",
  cold: "cold",
  dead: "dead",
};

export function normalizeStatus(raw: string): StatusCanonical {
  const key = raw.trim().toLowerCase();
  return STATUS_MAP[key] ?? "unknown";
}

// ---------------------------------------------------------------------------
// Source
// ---------------------------------------------------------------------------
//
// Collapses known channel-naming variants ("facebook"/"Facebook",
// "Website"/"website form", "walk in"/"Walk-in") into one slug per channel.
// "FB Ads" is kept distinct from organic "facebook" since it's a separate
// paid channel. Unrecognized non-blank values are slugified generically
// rather than discarded, so a future new source isn't silently lost.

const SOURCE_MAP: Record<string, string> = {
  website: "website",
  "website form": "website",
  facebook: "facebook",
  "fb ads": "fb_ads",
  "walk in": "walk_in",
  "walk-in": "walk_in",
  google: "google",
  referral: "referral",
  "cars.com": "cars_com",
  autotrader: "autotrader",
  instagram: "instagram",
  "phone call": "phone_call",
};

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

export function normalizeSource(raw: string): string {
  const key = raw.trim().toLowerCase();
  if (key === "") {
    return "unknown";
  }
  return SOURCE_MAP[key] ?? slugify(key);
}

// ---------------------------------------------------------------------------
// Budget
// ---------------------------------------------------------------------------
//
// Confirmed shapes: "$45,000" / "55000" / "45k" (all a specific figure,
// just formatted differently -> "exact"), "~45K" (explicit approximation
// marker -> "approx"), "under 40k" (a ceiling, not a point estimate ->
// "ceiling"). Anything that doesn't resolve to a number is left null
// rather than guessed at.

export interface NormalizedBudget {
  budgetAmount: number | null;
  budgetType: "exact" | "approx" | "ceiling" | null;
}

function parseNumericToken(token: string): number | null {
  const cleaned = token.replace(/[$,]/g, "").trim();

  const kMatch = /^(\d+(?:\.\d+)?)\s*k$/i.exec(cleaned);
  if (kMatch) {
    return Math.round(parseFloat(kMatch[1]) * 1000);
  }

  return /^\d+(?:\.\d+)?$/.test(cleaned) ? Math.round(parseFloat(cleaned)) : null;
}

export function normalizeBudget(raw: string): NormalizedBudget {
  const trimmed = raw.trim();
  if (trimmed === "") {
    return { budgetAmount: null, budgetType: null };
  }

  const underMatch = /^under\s+(.+)$/i.exec(trimmed);
  if (underMatch) {
    const amount = parseNumericToken(underMatch[1]);
    return amount !== null
      ? { budgetAmount: amount, budgetType: "ceiling" }
      : { budgetAmount: null, budgetType: null };
  }

  const approxMatch = /^~\s*(.+)$/.exec(trimmed);
  if (approxMatch) {
    const amount = parseNumericToken(approxMatch[1]);
    return amount !== null
      ? { budgetAmount: amount, budgetType: "approx" }
      : { budgetAmount: null, budgetType: null };
  }

  const amount = parseNumericToken(trimmed);
  return amount !== null
    ? { budgetAmount: amount, budgetType: "exact" }
    : { budgetAmount: null, budgetType: null };
}

// ---------------------------------------------------------------------------
// Trade-in
// ---------------------------------------------------------------------------
//
// "no"/"none"/blank all mean no known trade-in. "yes" confirms one without
// naming it. Anything else is treated as the customer's own free-text
// description of the vehicle (e.g. "2018 Civic 80k mi") and preserved
// as-is, only trimmed.

export interface NormalizedTradeIn {
  hasTradeIn: boolean;
  tradeInDescription: string | null;
}

export function normalizeTradeIn(raw: string): NormalizedTradeIn {
  const trimmed = raw.trim();
  const lower = trimmed.toLowerCase();

  if (trimmed === "" || lower === "no" || lower === "none") {
    return { hasTradeIn: false, tradeInDescription: null };
  }

  if (lower === "yes") {
    return { hasTradeIn: true, tradeInDescription: null };
  }

  return { hasTradeIn: true, tradeInDescription: trimmed };
}

// ---------------------------------------------------------------------------
// Vehicle interest
// ---------------------------------------------------------------------------
//
// Classifies without rewriting the customer's stated interest: a known make
// name anywhere in the text means a specific model ("Toyota Corolla"); one
// of the recurring vague phrases ("SUV - flexible", "not sure yet", ...)
// means a category; everything else (including blank, and junk like "test")
// is left "unknown" rather than guessed at.

const KNOWN_MAKES = [
  "toyota",
  "honda",
  "mazda",
  "bmw",
  "tesla",
  "chevy",
  "chevrolet",
  "hyundai",
  "kia",
  "jeep",
  "ford",
  "nissan",
  "subaru",
];

const KNOWN_CATEGORY_PHRASES = new Set([
  "suv - flexible",
  "sedan, something reliable",
  "electric, any brand",
  "not sure yet",
]);

export function classifyVehicleInterest(
  raw: string,
): "specific_model" | "category" | "unknown" {
  const trimmed = raw.trim();
  if (trimmed === "") {
    return "unknown";
  }

  const lower = trimmed.toLowerCase();
  if (KNOWN_MAKES.some((make) => lower.includes(make))) {
    return "specific_model";
  }
  if (KNOWN_CATEGORY_PHRASES.has(lower)) {
    return "category";
  }
  return "unknown";
}
