"use client";

import { useEffect } from "react";
import type { DuplicateCandidate, Lead } from "@/types/domain";
import { PriorityBadge } from "./PriorityBadge";
import { PriorityBreakdown } from "./PriorityBreakdown";
import { AIInsight } from "./AIInsight";
import { LeadInfo } from "./LeadInfo";
import { formatSourceLabel, formatStatusLabel, orPlaceholder } from "./format";

interface LeadDetailProps {
  lead: Lead;
  allLeads: Lead[];
  duplicates: DuplicateCandidate[];
  onClose: () => void;
}

/**
 * Slide-over detail panel for one lead, explaining exactly why it received
 * its priority score. Rendered as an overlay on top of the dashboard,
 * which stays mounted underneath — closing it never loses the All Leads
 * table's search/filter state, since that component is never unmounted.
 *
 * Purely presentational: every value comes directly from the already-
 * processed `lead` / `duplicates` (STEPs 2-8's output). Nothing here
 * recalculates the score, re-runs duplicate detection, or infers new AI
 * information — it only renders what the pipeline already produced.
 */
export function LeadDetail({ lead, allLeads, duplicates, onClose }: LeadDetailProps) {
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  const leadById = new Map(allLeads.map((other) => [other.id, other]));
  const duplicateCandidates = duplicates.filter(
    (candidate) => candidate.leadIdA === lead.id || candidate.leadIdB === lead.id,
  );

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/30" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="lead-detail-heading"
        className="flex h-full w-full max-w-xl flex-col overflow-y-auto bg-white shadow-xl"
        onClick={(event) => event.stopPropagation()}
      >
        {/* 1. Name + score */}
        <div className="sticky top-0 z-10 border-b border-neutral-200 bg-white p-5">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <h2 id="lead-detail-heading" className="truncate text-lg font-semibold text-neutral-900">
                {orPlaceholder(lead.fullName)}
              </h2>
              <p className="mt-0.5 text-xs text-neutral-500">
                #{lead.id} · {formatStatusLabel(lead.status)} · {formatSourceLabel(lead.source)}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close lead detail"
              className="shrink-0 rounded-md p-1.5 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700 focus:outline-none focus:ring-2 focus:ring-neutral-400"
            >
              <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="h-5 w-5" aria-hidden="true">
                <path d="M6.28 5.22a.75.75 0 00-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 101.06 1.06L10 11.06l3.72 3.72a.75.75 0 101.06-1.06L11.06 10l3.72-3.72a.75.75 0 00-1.06-1.06L10 8.94 6.28 5.22z" />
              </svg>
            </button>
          </div>

          {lead.priority ? (
            <div className="mt-3 flex items-center gap-2">
              <span className="text-2xl font-semibold tabular-nums text-neutral-900">{lead.priority.total}</span>
              <PriorityBadge band={lead.priority.band} />
            </div>
          ) : (
            <p className="mt-3 text-sm text-neutral-500">No priority score available.</p>
          )}
        </div>

        <div className="flex-1 space-y-6 p-5">
          {/* 2. Why this lead matters */}
          {lead.priority && <PriorityBreakdown priority={lead.priority} />}

          {/* 3. Contradictions / warnings — only when flagged */}
          {lead.ai?.statusContradiction.flag && (
            <div role="alert" className="rounded-md border border-[#d03b3b]/30 bg-[#d03b3b]/10 p-4">
              <p className="text-sm font-semibold text-[#9a2c2c]">Status contradiction detected</p>
              <p className="mt-1 text-sm text-neutral-700">
                CRM status: <span className="font-medium">{formatStatusLabel(lead.status)}</span>
              </p>
              <p className="mt-1 text-sm text-neutral-700">
                {orPlaceholder(lead.ai.statusContradiction.explanation)}
              </p>
            </div>
          )}

          {/* 4. AI insight — only when AI enrichment ran for this lead */}
          {lead.ai && <AIInsight ai={lead.ai} />}

          {/* 5. Customer / deal information */}
          <LeadInfo lead={lead} />

          {/* 6. Raw sales notes, preserved exactly */}
          <div>
            <h3 className="text-sm font-semibold text-neutral-900">Sales notes</h3>
            <p className="mt-2 whitespace-pre-wrap rounded-md bg-neutral-50 p-3 text-sm text-neutral-800">
              {orPlaceholder(lead.raw.salesNotes)}
            </p>
          </div>

          {/* 7. Data quality */}
          <div>
            <h3 className="text-sm font-semibold text-neutral-900">Data quality</h3>
            <dl className="mt-2 divide-y divide-neutral-100">
              <div className="flex items-start justify-between gap-3 py-1.5">
                <dt className="text-xs text-neutral-500">Junk/test record</dt>
                <dd className="text-sm text-neutral-900">{lead.quality.isJunk ? "Yes" : "No"}</dd>
              </div>
              {lead.quality.isJunk && (
                <div className="flex items-start justify-between gap-3 py-1.5">
                  <dt className="text-xs text-neutral-500">Junk reason</dt>
                  <dd className="max-w-[65%] text-right text-sm text-neutral-900">
                    {orPlaceholder(lead.quality.junkReason)}
                  </dd>
                </div>
              )}
              <div className="flex items-start justify-between gap-3 py-1.5">
                <dt className="text-xs text-neutral-500">Missing contact information</dt>
                <dd className="text-sm text-neutral-900">{lead.quality.missingContactInfo ? "Yes" : "No"}</dd>
              </div>
              <div className="flex items-start justify-between gap-3 py-1.5">
                <dt className="text-xs text-neutral-500">Date confidence issues</dt>
                <dd className="max-w-[65%] text-right text-sm text-neutral-900">
                  {lead.quality.dateConfidenceIssues.length > 0
                    ? lead.quality.dateConfidenceIssues.join("; ")
                    : "None"}
                </dd>
              </div>
            </dl>
          </div>

          {/* 7. Duplicate information */}
          {duplicateCandidates.length > 0 && (
            <div>
              <h3 className="text-sm font-semibold text-neutral-900">Possible duplicates</h3>
              <ul className="mt-2 space-y-2">
                {duplicateCandidates.map((candidate) => {
                  const otherId = candidate.leadIdA === lead.id ? candidate.leadIdB : candidate.leadIdA;
                  const other = leadById.get(otherId);
                  return (
                    <li key={`${candidate.leadIdA}-${candidate.leadIdB}`} className="rounded-md border border-neutral-200 p-3">
                      <p className="text-sm text-neutral-900">
                        {orPlaceholder(other?.fullName ?? null)} <span className="text-neutral-400">#{otherId}</span>
                      </p>
                      <p className="mt-1 text-xs text-neutral-500">
                        {candidate.confidence === "high" ? "High" : "Medium"} confidence · Matched on{" "}
                        {candidate.matchedOn.join(", ")}
                      </p>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
