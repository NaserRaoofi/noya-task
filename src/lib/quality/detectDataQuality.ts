import type { DataQualityFlags, RawLeadRow, NormalizedDate } from "@/types/domain";
import type { NormalizedFields } from "@/lib/normalization/normalizeLead";

/**
 * Flags junk/test records and data-quality issues for a single lead.
 *
 * Purely structural and deterministic — no AI, no sales_notes parsing.
 * sales_notes is deliberately never inspected here: the real dataset
 * contains a legitimate lead whose note mentions a "test drove" test
 * drive, and keyword-matching "test" in free text would misclassify it as
 * junk. Junk detection instead relies only on the structured fields
 * (name, phone, email, vehicle_interest) and how many of them are blank.
 *
 * This stage never deletes or repairs a record — it only flags. Both the
 * raw row and its normalized fields stay exactly as produced by earlier
 * pipeline stages.
 */
export function detectDataQuality(raw: RawLeadRow, normalized: NormalizedFields): DataQualityFlags {
  const strongSignals = collectStrongJunkSignals(raw, normalized);
  const isJunk = strongSignals.length >= 2;

  return {
    isJunk,
    junkReason: isJunk ? strongSignals.join("; ") : null,
    dateConfidenceIssues: collectDateConfidenceIssues(normalized),
    // Missing contact info alone is never a junk signal (see collectStrongJunkSignals) —
    // e.g. L-1044 (David Wilson) is a legitimate lead with neither a phone nor an email.
    missingContactInfo: !normalized.contact.phoneValid && !normalized.contact.emailValid,
  };
}

// ---------------------------------------------------------------------------
// Junk / test detection
// ---------------------------------------------------------------------------
//
// Each check below is "strong" in the sense that it's very unlikely to fire
// on a genuine customer record by accident (verified against every row in
// the real dataset — see STEP 4 report). A single strong signal is still
// not enough on its own (e.g. one bad phone digit-count could plausibly be
// a data-entry mistake on a real lead); isJunk requires at least two,
// matching the spec's "multiple strong signals" guidance.

const PLACEHOLDER_WORDS = new Set([
  "test",
  "asdf",
  "n/a",
  "na",
  "none",
  "example",
  "sample",
  "foo",
  "bar",
  "xxx",
  "placeholder",
  "unknown",
  "qwerty",
]);

const PLACEHOLDER_EMAIL_DOMAINS = new Set([
  "test.com",
  "example.com",
  "test.org",
  "example.org",
  "example.net",
  "sample.com",
  "mailinator.com",
]);

/** A phone with this few digits can't fit any real format seen in this dataset (the shortest real one has 10). */
const MIN_PLAUSIBLE_PHONE_DIGITS = 9;

/** date_created, phone, email, source, vehicle_interest, budget, trade_in, status, last_contact, sales_notes — every RawLeadRow field except leadId/fullName. */
const OPTIONAL_RAW_FIELDS: (keyof RawLeadRow)[] = [
  "dateCreated",
  "phone",
  "email",
  "source",
  "vehicleInterest",
  "budget",
  "tradeIn",
  "status",
  "lastContact",
  "salesNotes",
];

/** At least this many of the ten optional fields being blank means there's barely a usable record at all. */
const SPARSE_RECORD_THRESHOLD = 6;

function collectStrongJunkSignals(raw: RawLeadRow, normalized: NormalizedFields): string[] {
  const signals: string[] = [];

  if (isPlaceholderText(raw.fullName)) {
    signals.push(`placeholder name ("${raw.fullName.trim()}")`);
  }

  if (isPlaceholderText(raw.vehicleInterest)) {
    signals.push(`placeholder vehicle_interest ("${raw.vehicleInterest.trim()}")`);
  }

  if (normalized.contact.email && isPlaceholderEmailDomain(normalized.contact.email)) {
    signals.push(`placeholder email domain ("${normalized.contact.email}")`);
  }

  const phoneDigits = raw.phone.replace(/\D/g, "");
  if (phoneDigits.length > 0 && phoneDigits.length < MIN_PLAUSIBLE_PHONE_DIGITS) {
    signals.push(`phone number too short to be real (${phoneDigits.length} digit(s): "${raw.phone.trim()}")`);
  }

  const blankFieldCount = OPTIONAL_RAW_FIELDS.filter((field) => raw[field].trim() === "").length;
  if (blankFieldCount >= SPARSE_RECORD_THRESHOLD) {
    signals.push(`record is almost entirely blank (${blankFieldCount}/${OPTIONAL_RAW_FIELDS.length} optional fields empty)`);
  }

  return signals;
}

/** True when every whitespace-separated token of the value is a known placeholder word (e.g. "Test Test", "asdf asdf", "test"). */
function isPlaceholderText(value: string): boolean {
  const tokens = value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return tokens.length > 0 && tokens.every((token) => PLACEHOLDER_WORDS.has(token));
}

function isPlaceholderEmailDomain(normalizedEmail: string): boolean {
  const atIndex = normalizedEmail.lastIndexOf("@");
  if (atIndex === -1) {
    return false;
  }
  return PLACEHOLDER_EMAIL_DOMAINS.has(normalizedEmail.slice(atIndex + 1));
}

// ---------------------------------------------------------------------------
// Date quality
// ---------------------------------------------------------------------------
//
// Individual date parsing/confidence already happened in normalization;
// this stage only reports what that confidence implies for data quality,
// plus the one thing normalization couldn't check on its own: whether the
// two dates on a single lead are consistent with each other.

function collectDateConfidenceIssues(normalized: NormalizedFields): string[] {
  const issues: string[] = [];

  // date_created is fundamental record metadata — every lead should have
  // one, so any non-"high" confidence (including blank) is worth flagging.
  if (normalized.createdAt.confidence !== "high") {
    issues.push(`date_created ${describeDateIssue(normalized.createdAt)}`);
  }

  // last_contact is legitimately blank for a lead that hasn't been
  // contacted yet — that's not a quality problem. Only flag it when a
  // value is present but ambiguous or unparseable.
  if (normalized.lastContact.raw.trim() !== "" && normalized.lastContact.confidence !== "high") {
    issues.push(`last_contact ${describeDateIssue(normalized.lastContact)}`);
  }

  if (normalized.createdAt.parsed && normalized.lastContact.parsed) {
    if (normalized.lastContact.parsed < normalized.createdAt.parsed) {
      issues.push(
        `last_contact (${normalized.lastContact.parsed}) is before date_created (${normalized.createdAt.parsed})`,
      );
    }
  }

  return issues;
}

function describeDateIssue(date: NormalizedDate): string {
  if (date.confidence === "unparseable") {
    return date.raw.trim() === "" ? "is missing" : `is unparseable (raw: "${date.raw}")`;
  }
  return `is ambiguous (raw: "${date.raw}", interpreted as ${date.parsed})`;
}
