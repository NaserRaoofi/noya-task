import type { PriorityScore } from "@/types/domain";

/**
 * Renders `lead.priority.breakdown` exactly as the scoring engine produced
 * it — every factor, reason, and point value here is read directly from
 * the existing array. Nothing is recalculated or re-derived in the UI.
 */
export function PriorityBreakdown({ priority }: { priority: PriorityScore }) {
  return (
    <div>
      <h3 className="text-sm font-semibold text-neutral-900">Why this lead matters</h3>

      {priority.breakdown.length === 0 ? (
        <p className="mt-2 text-sm text-neutral-500">No scoring factors were recorded for this lead.</p>
      ) : (
        <ul className="mt-2 divide-y divide-neutral-100">
          {priority.breakdown.map((entry, index) => (
            <li key={`${entry.factor}-${index}`} className="flex items-start justify-between gap-3 py-2">
              <div className="min-w-0">
                <p className="text-sm font-medium text-neutral-900">{entry.factor}</p>
                {entry.reason && <p className="mt-0.5 text-xs text-neutral-500">{entry.reason}</p>}
              </div>
              <span
                className={`shrink-0 text-sm font-semibold tabular-nums ${
                  entry.points > 0 ? "text-[#006300]" : entry.points < 0 ? "text-[#d03b3b]" : "text-neutral-500"
                }`}
              >
                {entry.points > 0 ? `+${entry.points}` : entry.points}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
