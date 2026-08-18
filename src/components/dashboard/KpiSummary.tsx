import type { ProcessResult } from "@/types/domain";
import { hasAnyDataQualityIssue } from "./format";

interface Tile {
  label: string;
  value: number;
  accent?: "high" | "medium" | "low";
}

/** Every number here is read directly off ProcessResult / derived from leads[] — nothing hardcoded. */
export function KpiSummary({ result }: { result: ProcessResult }) {
  const bandCounts = { high: 0, medium: 0, low: 0 };
  for (const lead of result.leads) {
    if (lead.priority) bandCounts[lead.priority.band]++;
  }
  const dataQualityIssueCount = result.leads.filter(hasAnyDataQualityIssue).length;

  const tiles: Tile[] = [
    { label: "Total leads", value: result.summary.totalRows },
    { label: "High priority", value: bandCounts.high, accent: "high" },
    { label: "Medium priority", value: bandCounts.medium, accent: "medium" },
    { label: "Low priority", value: bandCounts.low, accent: "low" },
    { label: "Junk/test records", value: result.summary.junkFiltered },
    { label: "Duplicate pairs", value: result.summary.duplicatePairs },
    { label: "Contradictions", value: result.summary.contradictions },
    { label: "Data-quality issues", value: dataQualityIssueCount },
  ];

  const accentClass: Record<NonNullable<Tile["accent"]>, string> = {
    high: "text-[#9a2c2c]",
    medium: "text-[#8a5c00]",
    low: "text-neutral-600",
  };

  return (
    <section aria-label="Summary" className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {tiles.map((tile) => (
        <div key={tile.label} className="rounded-lg border border-neutral-200 bg-white p-4 shadow-sm">
          <dt className="text-xs font-medium text-neutral-500">{tile.label}</dt>
          <dd
            className={`mt-1 text-2xl font-semibold tabular-nums ${tile.accent ? accentClass[tile.accent] : "text-neutral-900"}`}
          >
            {tile.value}
          </dd>
        </div>
      ))}
    </section>
  );
}
