import type { Lead } from "@/types/domain";
import { EmptyState } from "./EmptyState";
import { orPlaceholder } from "./format";

const PREVIEW_LIMIT = 5;

interface Category {
  title: string;
  leads: Lead[];
  render: (lead: Lead) => string;
}

/** Surfaces the deterministic quality flags already computed by the pipeline (STEP 4/4A) — no new rules are evaluated here. */
export function DataQualitySection({ leads }: { leads: Lead[] }) {
  const categories: Category[] = [
    {
      title: "Unparseable / ambiguous dates",
      leads: leads.filter((lead) => lead.quality.dateConfidenceIssues.length > 0),
      render: (lead) => lead.quality.dateConfidenceIssues.join("; "),
    },
    {
      title: "Malformed emails",
      leads: leads.filter((lead) => lead.contact.email !== null && !lead.contact.emailValid),
      render: (lead) => orPlaceholder(lead.contact.email),
    },
    {
      title: "Missing contact information",
      leads: leads.filter((lead) => lead.quality.missingContactInfo),
      render: () => "No usable phone or email on file",
    },
    {
      title: "Junk / test records",
      leads: leads.filter((lead) => lead.quality.isJunk),
      render: (lead) => orPlaceholder(lead.quality.junkReason),
    },
  ];

  const totalIssues = categories.reduce((sum, category) => sum + category.leads.length, 0);

  return (
    <section aria-labelledby="data-quality-heading" className="rounded-lg border border-neutral-200 bg-white p-5 shadow-sm">
      <h2 id="data-quality-heading" className="text-sm font-semibold text-neutral-900">
        Data quality
      </h2>
      <p className="mt-0.5 text-xs text-neutral-500">Flags are informational — no record is ever hidden or removed.</p>

      {totalIssues === 0 ? (
        <div className="mt-4">
          <EmptyState message="No data-quality issues found." />
        </div>
      ) : (
        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
          {categories.map((category) => (
            <div key={category.title}>
              <h3 className="text-xs font-semibold text-neutral-700">
                {category.title} <span className="font-normal text-neutral-400">({category.leads.length})</span>
              </h3>
              {category.leads.length === 0 ? (
                <p className="mt-1 text-xs text-neutral-400">None</p>
              ) : (
                <ul className="mt-1 space-y-1">
                  {category.leads.slice(0, PREVIEW_LIMIT).map((lead) => (
                    <li key={lead.id} className="truncate text-xs text-neutral-600" title={category.render(lead)}>
                      <span className="font-medium text-neutral-800">{orPlaceholder(lead.fullName)}</span>
                      {" — "}
                      {category.render(lead)}
                    </li>
                  ))}
                  {category.leads.length > PREVIEW_LIMIT && (
                    <li className="text-xs text-neutral-400">
                      +{category.leads.length - PREVIEW_LIMIT} more
                    </li>
                  )}
                </ul>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
