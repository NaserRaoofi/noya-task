import type { Lead } from "@/types/domain";
import { PriorityBadge } from "./PriorityBadge";
import { EmptyState } from "./EmptyState";
import { formatSourceLabel, formatStatusLabel, orPlaceholder, topBreakdownReason } from "./format";

const TOP_N = 5;

interface AttentionNowSectionProps {
  leads: Lead[];
  onSelectLead?: (leadId: string) => void;
}

/** The leads a manager should look at first — sorted by priority.total, highest first. Purely a sort/slice of what the pipeline already computed; no scoring logic lives here. */
export function AttentionNowSection({ leads, onSelectLead }: AttentionNowSectionProps) {
  const ranked = leads
    .filter((lead): lead is Lead & { priority: NonNullable<Lead["priority"]> } => lead.priority !== null)
    .sort((a, b) => b.priority.total - a.priority.total)
    .slice(0, TOP_N);

  return (
    <section aria-labelledby="attention-now-heading" className="rounded-lg border border-neutral-200 bg-white p-5 shadow-sm">
      <h2 id="attention-now-heading" className="text-sm font-semibold text-neutral-900">
        Attention now
      </h2>
      <p className="mt-0.5 text-xs text-neutral-500">The top {TOP_N} leads by priority score.</p>

      {ranked.length === 0 ? (
        <div className="mt-4">
          <EmptyState message="No scored leads yet." />
        </div>
      ) : (
        <ul className="mt-4 divide-y divide-neutral-100">
          {ranked.map((lead) => (
            <li key={lead.id}>
              <button
                type="button"
                onClick={() => onSelectLead?.(lead.id)}
                className="flex w-full flex-wrap items-start justify-between gap-3 rounded-md py-3 text-left first:pt-0 last:pb-0 hover:bg-neutral-50 focus:outline-none focus:ring-2 focus:ring-neutral-400 focus:ring-inset"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-neutral-900">
                    {orPlaceholder(lead.fullName)}{" "}
                    <span className="font-normal text-neutral-400">#{lead.id}</span>
                  </p>
                  <p className="mt-0.5 text-xs text-neutral-500">
                    {formatStatusLabel(lead.status)} · {formatSourceLabel(lead.source)}
                  </p>
                  <p className="mt-1 max-w-md text-xs text-neutral-600">
                    {topBreakdownReason(lead.priority) ?? "No standout factor — mostly baseline signals."}
                  </p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <span className="text-lg font-semibold tabular-nums text-neutral-900">{lead.priority.total}</span>
                  <PriorityBadge band={lead.priority.band} />
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
