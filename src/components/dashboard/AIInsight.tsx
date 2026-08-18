import type { AIEnrichment } from "@/types/domain";
import { formatDealType, formatLanguage, formatPriceSensitivity, formatYesNo, orPlaceholder } from "./format";

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-3 py-1.5">
      <dt className="text-xs text-neutral-500">{label}</dt>
      <dd className="max-w-[65%] text-right text-sm text-neutral-900">{value}</dd>
    </div>
  );
}

/**
 * Renders exactly what AI enrichment (STEP 6A/6B — canned-phrase or LLM)
 * produced for this lead. Every value comes straight from `ai`; nothing is
 * inferred, generated, or embellished in the UI. Only rendered by the
 * caller when `lead.ai` is not null.
 */
export function AIInsight({ ai }: { ai: AIEnrichment }) {
  return (
    <div>
      <h3 className="text-sm font-semibold text-neutral-900">AI insight</h3>
      <dl className="mt-2 divide-y divide-neutral-100">
        <Field label="Intent" value={orPlaceholder(ai.intentCategory)} />
        <Field label="Urgency" value={ai.urgency.flag ? `Yes — ${orPlaceholder(ai.urgency.reason)}` : "No"} />
        <Field label="Process failure (dealership dropped the ball)" value={formatYesNo(ai.processFailureFlag)} />
        <Field
          label="Status contradiction"
          value={ai.statusContradiction.flag ? `Yes — ${orPlaceholder(ai.statusContradiction.explanation)}` : "No"}
        />
        <Field label="Deal type" value={formatDealType(ai.dealType)} />
        <Field
          label="Competitor mentioned"
          value={
            ai.competitorMention
              ? `${orPlaceholder(ai.competitorMention.name)}${
                  ai.competitorMention.price !== null
                    ? ` — $${ai.competitorMention.price.toLocaleString("en-US")}`
                    : ""
                }`
              : "—"
          }
        />
        <Field label="Loyalty signal" value={formatYesNo(ai.loyaltySignal)} />
        <Field label="Price sensitivity" value={formatPriceSensitivity(ai.priceSensitivity)} />
        <Field label="Decision-maker note" value={orPlaceholder(ai.decisionMakerNote)} />
        <Field label="Language" value={formatLanguage(ai.language)} />
      </dl>

      {ai.noteTranslation && (
        <div className="mt-3">
          <p className="text-xs font-medium text-neutral-500">Translation</p>
          <p className="mt-0.5 text-sm text-neutral-800">{ai.noteTranslation}</p>
        </div>
      )}

      <div className="mt-3 rounded-md bg-neutral-50 p-3">
        <p className="text-xs font-medium text-neutral-500">Rationale</p>
        <p className="mt-0.5 text-sm text-neutral-800">{ai.rationale}</p>
      </div>
    </div>
  );
}
