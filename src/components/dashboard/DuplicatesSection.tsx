import type { Lead, ProcessResult } from "@/types/domain";
import { EmptyState } from "./EmptyState";
import { orPlaceholder } from "./format";

const MATCHED_ON_LABEL: Record<string, string> = { phone: "Phone", email: "Email", name: "Name" };

/** Renders the duplicate candidates the pipeline already found — this section performs no matching of its own. */
export function DuplicatesSection({ result }: { result: ProcessResult }) {
  const leadById = new Map<string, Lead>(result.leads.map((lead) => [lead.id, lead]));

  return (
    <section aria-labelledby="duplicates-heading" className="rounded-lg border border-neutral-200 bg-white p-5 shadow-sm">
      <h2 id="duplicates-heading" className="text-sm font-semibold text-neutral-900">
        Possible duplicates
      </h2>
      <p className="mt-0.5 text-xs text-neutral-500">
        {result.duplicates.length} candidate pair{result.duplicates.length === 1 ? "" : "s"} — never merged automatically.
      </p>

      {result.duplicates.length === 0 ? (
        <div className="mt-4">
          <EmptyState message="No possible duplicates found." />
        </div>
      ) : (
        <ul className="mt-4 divide-y divide-neutral-100">
          {result.duplicates.map((candidate) => {
            const leadA = leadById.get(candidate.leadIdA);
            const leadB = leadById.get(candidate.leadIdB);
            return (
              <li key={`${candidate.leadIdA}-${candidate.leadIdB}`} className="py-3 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm text-neutral-900">
                    <span className="font-medium">{orPlaceholder(leadA?.fullName ?? null)}</span>{" "}
                    <span className="text-neutral-400">#{candidate.leadIdA}</span>
                    <span className="mx-2 text-neutral-300">↔</span>
                    <span className="font-medium">{orPlaceholder(leadB?.fullName ?? null)}</span>{" "}
                    <span className="text-neutral-400">#{candidate.leadIdB}</span>
                  </p>
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${
                      candidate.confidence === "high"
                        ? "bg-[#d03b3b]/10 text-[#9a2c2c]"
                        : "bg-neutral-100 text-neutral-600"
                    }`}
                  >
                    {candidate.confidence === "high" ? "High confidence" : "Medium confidence"}
                  </span>
                </div>
                <p className="mt-1 text-xs text-neutral-500">
                  Matched on {candidate.matchedOn.map((field) => MATCHED_ON_LABEL[field] ?? field).join(", ")}
                </p>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
