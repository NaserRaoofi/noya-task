import type { Lead } from "@/types/domain";
import { formatBudget, formatBudgetType, formatTradeIn, orPlaceholder } from "./format";

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-3 py-1.5">
      <dt className="text-xs text-neutral-500">{label}</dt>
      <dd className="max-w-[65%] text-right text-sm text-neutral-900">{value}</dd>
    </div>
  );
}

/**
 * Contact, deal, and original (as-entered) fields for one lead. Every
 * value is read directly from the existing Lead — an invalid/missing
 * contact field renders as "—" rather than a fabricated substitute, and
 * the "original" column shows the literal raw CSV values (not the
 * normalized ones already shown in the panel header) for audit purposes.
 */
export function LeadInfo({ lead }: { lead: Lead }) {
  return (
    <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
      <div>
        <h3 className="text-sm font-semibold text-neutral-900">Contact</h3>
        <dl className="mt-2 divide-y divide-neutral-100">
          <Field
            label="Phone"
            value={lead.contact.phoneValid && lead.contact.phoneE164 ? lead.contact.phoneE164 : "—"}
          />
          <Field label="Email" value={lead.contact.emailValid && lead.contact.email ? lead.contact.email : "—"} />
        </dl>

        <h3 className="mt-4 text-sm font-semibold text-neutral-900">Deal</h3>
        <dl className="mt-2 divide-y divide-neutral-100">
          <Field label="Vehicle interest" value={orPlaceholder(lead.raw.vehicleInterest)} />
          <Field label="Budget" value={formatBudget(lead.deal.budgetAmount)} />
          <Field label="Budget type" value={formatBudgetType(lead.deal.budgetType)} />
          <Field label="Trade-in" value={formatTradeIn(lead.deal)} />
        </dl>
      </div>

      <div>
        <h3 className="text-sm font-semibold text-neutral-900">Original lead information</h3>
        <dl className="mt-2 divide-y divide-neutral-100">
          <Field label="Source (as entered)" value={orPlaceholder(lead.raw.source)} />
          <Field label="Status (as entered)" value={orPlaceholder(lead.raw.status)} />
          <Field label="Date created (as entered)" value={orPlaceholder(lead.raw.dateCreated)} />
          <Field label="Last contact (as entered)" value={orPlaceholder(lead.raw.lastContact)} />
        </dl>
      </div>
    </div>
  );
}
