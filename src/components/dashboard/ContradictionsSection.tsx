import type { Lead } from "@/types/domain";
import { EmptyState } from "./EmptyState";
import { formatStatusLabel, orPlaceholder } from "./format";

/** Leads whose AI-derived note interpretation conflicts with their structured status (e.g. marked "dead" but the note describes active interest) — the AI-flagged "hidden opportunity" worklist. */
export function ContradictionsSection({ leads }: { leads: Lead[] }) {
  const contradictions = leads.filter((lead) => lead.ai?.statusContradiction.flag === true);

  return (
    <section aria-labelledby="contradictions-heading" className="rounded-lg border border-neutral-200 bg-white p-5 shadow-sm">
      <h2 id="contradictions-heading" className="text-sm font-semibold text-neutral-900">
        Status contradictions
      </h2>
      <p className="mt-0.5 text-xs text-neutral-500">
        Leads where the AI found the note disagrees with the recorded status.
      </p>

      {contradictions.length === 0 ? (
        <div className="mt-4">
          <EmptyState message="No status contradictions detected." />
        </div>
      ) : (
        <ul className="mt-4 divide-y divide-neutral-100">
          {contradictions.map((lead) => (
            <li key={lead.id} className="flex flex-wrap items-start justify-between gap-3 py-3 first:pt-0 last:pb-0">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-neutral-900">
                  {orPlaceholder(lead.fullName)}{" "}
                  <span className="font-normal text-neutral-400">#{lead.id}</span>
                </p>
                <p className="mt-0.5 text-xs text-neutral-500">Status: {formatStatusLabel(lead.status)}</p>
                <p className="mt-1 max-w-md text-xs text-neutral-600">
                  {orPlaceholder(lead.ai?.statusContradiction.explanation ?? null)}
                </p>
              </div>
              <span className="shrink-0 text-sm font-semibold tabular-nums text-neutral-900">
                {orPlaceholder(lead.priority?.total ?? null)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
