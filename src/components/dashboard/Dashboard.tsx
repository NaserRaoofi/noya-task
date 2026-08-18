"use client";

import { useState } from "react";
import type { ProcessResult } from "@/types/domain";
import { KpiSummary } from "./KpiSummary";
import { AttentionNowSection } from "./AttentionNowSection";
import { ContradictionsSection } from "./ContradictionsSection";
import { DuplicatesSection } from "./DuplicatesSection";
import { DataQualitySection } from "./DataQualitySection";
import { AllLeadsTable } from "./AllLeadsTable";
import { LeadDetail } from "./LeadDetail";

/**
 * The lead-intelligence dashboard, rendered from a already-fetched
 * ProcessResult. Purely presentational — every number and list comes
 * directly from `result`; nothing here re-derives pipeline decisions
 * (scoring, quality, duplicates, enrichment all already happened server-side).
 *
 * Lead selection is owned here (not in AllLeadsTable) so the detail panel
 * can render as an overlay ON TOP of the still-mounted dashboard — closing
 * it never resets All Leads' search/filter state, since that component
 * never unmounts.
 */
export function Dashboard({ result }: { result: ProcessResult }) {
  const [selectedLeadId, setSelectedLeadId] = useState<string | null>(null);
  const selectedLead = selectedLeadId ? (result.leads.find((lead) => lead.id === selectedLeadId) ?? null) : null;

  return (
    <div className="w-full space-y-6">
      <KpiSummary result={result} />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <AttentionNowSection leads={result.leads} onSelectLead={setSelectedLeadId} />
        <ContradictionsSection leads={result.leads} />
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <DuplicatesSection result={result} />
        <DataQualitySection leads={result.leads} />
      </div>

      <AllLeadsTable leads={result.leads} onSelectLead={setSelectedLeadId} />

      {selectedLead && (
        <LeadDetail
          lead={selectedLead}
          allLeads={result.leads}
          duplicates={result.duplicates}
          onClose={() => setSelectedLeadId(null)}
        />
      )}
    </div>
  );
}
