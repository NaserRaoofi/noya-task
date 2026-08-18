import type { Lead, DuplicateCandidate } from "@/types/domain";

/**
 * Finds candidate duplicate leads by matching normalized phone, normalized
 * email, and conservative fuzzy name similarity.
 *
 * Deterministic, O(n^2) over the lead list — at this dataset's scale
 * (hundreds of rows) a full pairwise comparison is simple, auditable, and
 * fast enough; a hashed pre-filter would only be worth the extra
 * complexity at a much larger scale.
 *
 * Candidates are only ever surfaced for manual review: this function never
 * merges, mutates, or deletes a Lead — it only returns evidence.
 */
export function findDuplicates(leads: Lead[]): DuplicateCandidate[] {
  const candidates: DuplicateCandidate[] = [];

  for (let i = 0; i < leads.length; i++) {
    for (let j = i + 1; j < leads.length; j++) {
      const a = leads[i];
      const b = leads[j];
      if (a.id === b.id) {
        continue; // never self-match, even if two rows somehow share an id
      }

      const candidate = evaluatePair(a, b);
      if (candidate) {
        candidates.push(candidate);
      }
    }
  }

  // i < j above guarantees each unordered pair is produced exactly once,
  // so there's no need to de-duplicate A/B vs B/A here.
  return candidates;
}

// ---------------------------------------------------------------------------
// Pair evaluation
// ---------------------------------------------------------------------------
//
// Order of evidence, strongest first: exact phone match, exact email match,
// then name similarity. Phone/email only ever compare *valid* normalized
// values — two blank or two invalid values are never treated as a match.
// A phone or email match alone is enough for "high" confidence; name
// similarity alone tops out at "medium", and is suppressed entirely when
// the two leads have a valid phone or email that actively *disagree* (real
// evidence they're different people, not just an absence of confirmation).

function evaluatePair(a: Lead, b: Lead): DuplicateCandidate | null {
  const matchedOn: DuplicateCandidate["matchedOn"] = [];
  const evidenceParts: string[] = [];
  let hasStrongMatch = false;

  if (phoneMatches(a, b)) {
    matchedOn.push("phone");
    evidenceParts.push(`same phone number (${a.contact.phoneE164})`);
    hasStrongMatch = true;
  }

  if (emailMatches(a, b)) {
    matchedOn.push("email");
    evidenceParts.push(`same email address (${a.contact.email})`);
    hasStrongMatch = true;
  }

  if (namesLikelyMatch(a.fullName, b.fullName)) {
    if (hasStrongMatch) {
      // Corroborating evidence alongside an already-strong identifier match.
      matchedOn.push("name");
      evidenceParts.push(`similar name ("${a.fullName.trim()}" vs "${b.fullName.trim()}")`);
    } else if (!hasConflictingContactInfo(a, b)) {
      // Name is the only evidence we have, and phone/email don't actively
      // disagree — genuinely can't rule this out, but it's not "certain".
      matchedOn.push("name");
      evidenceParts.push(
        `similar name ("${a.fullName.trim()}" vs "${b.fullName.trim()}"); no phone/email on file to confirm or rule out`,
      );
    }
    // If phone/email actively disagree, name similarity alone is not
    // treated as evidence — see the real "same name, different person"
    // cases validated in STEP 5's report (e.g. two different "Carlos
    // Davis" leads with different phones and different emails).
  }

  if (matchedOn.length === 0) {
    return null;
  }

  return {
    leadIdA: a.id,
    leadIdB: b.id,
    confidence: hasStrongMatch ? "high" : "medium",
    matchedOn,
    evidence: evidenceParts.join("; "),
  };
}

function phoneMatches(a: Lead, b: Lead): boolean {
  return (
    a.contact.phoneValid &&
    b.contact.phoneValid &&
    a.contact.phoneE164 !== null &&
    a.contact.phoneE164 === b.contact.phoneE164
  );
}

function emailMatches(a: Lead, b: Lead): boolean {
  return (
    a.contact.emailValid &&
    b.contact.emailValid &&
    a.contact.email !== null &&
    a.contact.email === b.contact.email
  );
}

/** True when both leads have a valid phone or valid email and those values disagree — active evidence they're different people. */
function hasConflictingContactInfo(a: Lead, b: Lead): boolean {
  const phoneConflict =
    a.contact.phoneValid && b.contact.phoneValid && a.contact.phoneE164 !== b.contact.phoneE164;
  const emailConflict =
    a.contact.emailValid && b.contact.emailValid && a.contact.email !== b.contact.email;
  return phoneConflict || emailConflict;
}

// ---------------------------------------------------------------------------
// Name similarity
// ---------------------------------------------------------------------------
//
// Deliberately NOT a generic "how similar are these two strings" score —
// whole-string similarity was tried against the real dataset and turned
// out to be a poor discriminator (e.g. "James Abutbul" vs "Daniel Abutbul"
// scores higher than "Jen Abutbul" vs "Jennifer Abutbul", purely because
// they share a common surname). Comparing first and last name separately,
// with a stricter bar on the last name, matches the real dataset far more
// cleanly. No fuzzy-matching library was added: this is a small, narrowly
// scoped need (comparing two short name strings), and a hand-rolled
// Levenshtein distance is simple enough to implement and test directly
// without taking on a dependency for it.

/** A last-name spelling variant (e.g. "Shapira"/"Shapiro", "Azoulay"/"Azulay") must be at least this similar. Calibrated against the real dataset: true variants scored >=0.857, unrelated surnames scored <=0.333. */
const LAST_NAME_SIMILARITY_THRESHOLD = 0.8;

/** Minimum length for a first-name prefix to count as a nickname (e.g. "Jen"/"Jennifer", "Alex"/"Alexander") — avoids matching on a single shared initial letter. */
const MIN_NICKNAME_PREFIX_LENGTH = 3;

function namesLikelyMatch(fullNameA: string, fullNameB: string): boolean {
  const a = splitName(fullNameA);
  const b = splitName(fullNameB);

  if (!a.last || !b.last) {
    return false;
  }

  if (similarity(a.last, b.last) < LAST_NAME_SIMILARITY_THRESHOLD) {
    return false;
  }

  return a.first === b.first || isNicknamePrefix(a.first, b.first);
}

function splitName(fullName: string): { first: string; last: string } {
  const tokens = fullName.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) {
    return { first: "", last: "" };
  }
  if (tokens.length === 1) {
    return { first: tokens[0], last: tokens[0] };
  }
  return { first: tokens[0], last: tokens[tokens.length - 1] };
}

/** True when the shorter name is a prefix of the longer one (e.g. "rob" -> "robert"). Does not attempt to resolve nicknames that aren't prefixes (e.g. "Mike"/"Michael") — those still get caught via phone/email, just without "name" as corroborating evidence. */
function isNicknamePrefix(first: string, second: string): boolean {
  const [shorter, longer] = first.length <= second.length ? [first, second] : [second, first];
  return shorter.length >= MIN_NICKNAME_PREFIX_LENGTH && longer.startsWith(shorter);
}

function similarity(a: string, b: string): number {
  const distance = levenshteinDistance(a, b);
  return 1 - distance / Math.max(a.length, b.length, 1);
}

function levenshteinDistance(a: string, b: string): number {
  const rows = a.length;
  const cols = b.length;
  let previousRow = Array.from({ length: cols + 1 }, (_, j) => j);

  for (let i = 1; i <= rows; i++) {
    const currentRow = [i];
    for (let j = 1; j <= cols; j++) {
      const substitutionCost = a[i - 1] === b[j - 1] ? 0 : 1;
      currentRow.push(
        Math.min(
          currentRow[j - 1] + 1, // insertion
          previousRow[j] + 1, // deletion
          previousRow[j - 1] + substitutionCost, // substitution
        ),
      );
    }
    previousRow = currentRow;
  }

  return previousRow[cols];
}
