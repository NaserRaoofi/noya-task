import type { AIEnrichment, DuplicateCandidate, Lead, ProcessResult, RawLeadRow } from "@/types/domain";
import { parseCsv } from "@/lib/csv/parseCsv";
import { normalizeLead, type NormalizedFields } from "@/lib/normalization/normalizeLead";
import { detectDataQuality } from "@/lib/quality/detectDataQuality";
import { findDuplicates } from "@/lib/duplicates/findDuplicates";
import { enrichLead } from "@/lib/enrichment/enrichLead";
import { computePriorityScore } from "@/lib/scoring/computePriorityScore";
import { mapWithConcurrencyLimit } from "@/utils/mapWithConcurrencyLimit";

/**
 * At most this many AI enrichment calls run concurrently. STEP 6B showed
 * only 17/205 real leads ever reach the LLM at all (everything else
 * resolves via the canned-phrase lookup inside enrichLead itself, with no
 * network call) — a small, fixed worker pool is enough; no queue system
 * is warranted for this prototype's scale.
 */
const DEFAULT_AI_CONCURRENCY = 3;

export interface ProcessLeadsOptions {
  /**
   * Single point-in-time anchor for the entire run, used everywhere a
   * stage needs "now" (relative dates during normalization, staleness
   * during scoring). Defaults to `new Date()` — tests pass a fixed value
   * so every stage in one run agrees on the same "now" and results stay
   * deterministic.
   */
  referenceDate?: Date;
  /** Max concurrent Anthropic calls. Defaults to DEFAULT_AI_CONCURRENCY. */
  aiConcurrency?: number;
}

/**
 * Runs the full lead-processing pipeline on raw CSV text:
 *
 *   parseCsv -> normalizeLead -> detectDataQuality -> findDuplicates
 *   -> enrichLead (canned-phrase-optimized, bounded concurrency)
 *   -> computePriorityScore -> ProcessResult
 *
 * Purely a composition of the already-implemented, independently-tested
 * stage modules — no business logic lives here. CSV parsing errors (bad
 * input) propagate to the caller as-is (CsvParseError) and fail the whole
 * run, matching every other deterministic stage: a single bad AI call is
 * recoverable, a genuinely malformed input file is not.
 *
 * An individual lead's AI enrichment failing (missing key, API/network
 * error, invalid model output) does NOT fail the run — that lead's `ai`
 * stays null (the same value it would have before enrichment ever ran)
 * and processing continues for the rest of the dataset. `raw` on every
 * Lead is exactly what parseCsv produced — nothing in this pipeline
 * mutates it.
 */
export async function processLeads(
  csvText: string,
  options: ProcessLeadsOptions = {},
): Promise<ProcessResult> {
  const referenceDate = options.referenceDate ?? new Date();
  const aiConcurrency = options.aiConcurrency ?? DEFAULT_AI_CONCURRENCY;

  // Deterministic stages: parseCsv throws CsvParseError on invalid input,
  // and that's allowed to propagate — an invalid file should fail the
  // whole request, not silently produce a partial result.
  const rawRows = parseCsv(csvText);

  const rows: { raw: RawLeadRow; normalized: NormalizedFields }[] = rawRows.map((raw) => ({
    raw,
    normalized: normalizeLead(raw, referenceDate),
  }));

  const partialLeads: Lead[] = rows.map(({ raw, normalized }) => ({
    id: raw.leadId,
    raw,
    fullName: raw.fullName,
    createdAt: normalized.createdAt,
    lastContact: normalized.lastContact,
    contact: normalized.contact,
    source: normalized.source,
    status: normalized.status,
    deal: normalized.deal,
    ai: null,
    priority: null,
    quality: detectDataQuality(raw, normalized),
    duplicateOf: null,
  }));

  // Duplicate detection needs the full normalized lead list at once.
  const duplicates: DuplicateCandidate[] = findDuplicates(partialLeads);

  // AI enrichment: bounded concurrency, per-lead failure isolation. Leads
  // whose notes match a canned phrase never reach the network at all —
  // that optimization lives inside enrichLead itself (STEP 6B) and is
  // preserved unchanged here.
  const aiResults = await mapWithConcurrencyLimit(rows, aiConcurrency, ({ raw, normalized }) =>
    safelyEnrich(raw, normalized),
  );

  const leads: Lead[] = partialLeads.map((lead, index) => {
    const withAi: Lead = { ...lead, ai: aiResults[index] };
    return { ...withAi, priority: computePriorityScore(withAi, duplicates, referenceDate) };
  });

  return {
    leads,
    duplicates,
    summary: buildSummary(leads, duplicates),
  };
}

/** Never throws: an AI failure for one lead becomes `null`, not a rejected batch. */
async function safelyEnrich(raw: RawLeadRow, normalized: NormalizedFields): Promise<AIEnrichment | null> {
  try {
    return await enrichLead(raw, normalized);
  } catch {
    // Deliberately not logged with lead content — see STEP 8 security
    // notes. The lead is still fully processed and scored on its
    // deterministic signals alone; `ai: null` here is indistinguishable
    // from "enrichment hasn't run yet" in the type, which is an accepted,
    // documented trade-off (see STEP 8 report) rather than a silent gap.
    return null;
  }
}

function buildSummary(leads: Lead[], duplicates: DuplicateCandidate[]): ProcessResult["summary"] {
  return {
    totalRows: leads.length,
    junkFiltered: leads.filter((lead) => lead.quality.isJunk).length,
    duplicatePairs: duplicates.length,
    contradictions: leads.filter((lead) => lead.ai?.statusContradiction.flag).length,
    unparseableDates: leads.filter(
      (lead) => lead.createdAt.confidence === "unparseable" || lead.lastContact.confidence === "unparseable",
    ).length,
    malformedEmails: leads.filter((lead) => lead.contact.email !== null && !lead.contact.emailValid).length,
  };
}
