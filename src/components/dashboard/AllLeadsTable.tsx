"use client";

import { useMemo, useState } from "react";
import type { Lead, PriorityScore } from "@/types/domain";
import { PriorityBadge } from "./PriorityBadge";
import { EmptyState } from "./EmptyState";
import { PLACEHOLDER, formatContact, formatDate, formatSourceLabel, formatStatusLabel, orPlaceholder } from "./format";

type BandFilter = "all" | PriorityScore["band"];
type SortDirection = "desc" | "asc";

interface AllLeadsTableProps {
  leads: Lead[];
  onSelectLead?: (leadId: string) => void;
}

/**
 * Full lead table with client-side search/filter/sort. Reads only what the
 * pipeline already produced on each Lead — no filtering/sorting result is
 * ever written back onto the lead objects themselves.
 */
export function AllLeadsTable({ leads, onSelectLead }: AllLeadsTableProps) {
  const [search, setSearch] = useState("");
  const [bandFilter, setBandFilter] = useState<BandFilter>("all");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [sortDirection, setSortDirection] = useState<SortDirection>("desc");

  const statusOptions = useMemo(() => Array.from(new Set(leads.map((lead) => lead.status))).sort(), [leads]);

  const filteredLeads = useMemo(() => {
    const query = search.trim().toLowerCase();

    const filtered = leads.filter((lead) => {
      if (bandFilter !== "all" && lead.priority?.band !== bandFilter) return false;
      if (statusFilter !== "all" && lead.status !== statusFilter) return false;
      if (query) {
        const matchesName = lead.fullName.toLowerCase().includes(query);
        const matchesId = lead.id.toLowerCase().includes(query);
        if (!matchesName && !matchesId) return false;
      }
      return true;
    });

    return [...filtered].sort((a, b) => {
      const totalA = a.priority?.total ?? -1;
      const totalB = b.priority?.total ?? -1;
      return sortDirection === "desc" ? totalB - totalA : totalA - totalB;
    });
  }, [leads, search, bandFilter, statusFilter, sortDirection]);

  const hasActiveFilters = search !== "" || bandFilter !== "all" || statusFilter !== "all";

  function clearFilters() {
    setSearch("");
    setBandFilter("all");
    setStatusFilter("all");
  }

  return (
    <section aria-labelledby="all-leads-heading" className="rounded-lg border border-neutral-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="all-leads-heading" className="text-sm font-semibold text-neutral-900">
          All leads
        </h2>
        <p className="text-xs text-neutral-500">
          {filteredLeads.length} of {leads.length} shown
        </p>
      </div>

      <div className="mt-4 flex flex-wrap items-end gap-3">
        <div className="min-w-[180px] flex-1">
          <label htmlFor="lead-search" className="block text-xs font-medium text-neutral-600">
            Search
          </label>
          <input
            id="lead-search"
            type="text"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Name or lead ID"
            className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-1.5 text-sm text-neutral-900 focus:border-neutral-500 focus:outline-none focus:ring-1 focus:ring-neutral-500"
          />
        </div>

        <div>
          <label htmlFor="band-filter" className="block text-xs font-medium text-neutral-600">
            Priority
          </label>
          <select
            id="band-filter"
            value={bandFilter}
            onChange={(event) => setBandFilter(event.target.value as BandFilter)}
            className="mt-1 rounded-md border border-neutral-300 px-2 py-1.5 text-sm text-neutral-900 focus:border-neutral-500 focus:outline-none focus:ring-1 focus:ring-neutral-500"
          >
            <option value="all">All</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>
        </div>

        <div>
          <label htmlFor="status-filter" className="block text-xs font-medium text-neutral-600">
            Status
          </label>
          <select
            id="status-filter"
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value)}
            className="mt-1 rounded-md border border-neutral-300 px-2 py-1.5 text-sm text-neutral-900 focus:border-neutral-500 focus:outline-none focus:ring-1 focus:ring-neutral-500"
          >
            <option value="all">All</option>
            {statusOptions.map((status) => (
              <option key={status} value={status}>
                {formatStatusLabel(status)}
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          onClick={() => setSortDirection((direction) => (direction === "desc" ? "asc" : "desc"))}
          className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm text-neutral-700 hover:bg-neutral-50 focus:outline-none focus:ring-1 focus:ring-neutral-500"
        >
          Priority {sortDirection === "desc" ? "↓" : "↑"}
        </button>

        {hasActiveFilters && (
          <button
            type="button"
            onClick={clearFilters}
            className="text-sm text-neutral-500 underline underline-offset-2 hover:text-neutral-700"
          >
            Clear filters
          </button>
        )}
      </div>

      {filteredLeads.length === 0 ? (
        <div className="mt-4">
          <EmptyState
            message="No leads match your filters."
            action={
              hasActiveFilters ? (
                <button
                  type="button"
                  onClick={clearFilters}
                  className="rounded-md border border-neutral-300 px-3 py-1 text-xs text-neutral-700 hover:bg-neutral-50"
                >
                  Clear filters
                </button>
              ) : undefined
            }
          />
        </div>
      ) : (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead>
              <tr className="border-b border-neutral-200 text-xs text-neutral-500">
                <th scope="col" className="py-2 pr-3 font-medium">Lead</th>
                <th scope="col" className="py-2 pr-3 font-medium">Status</th>
                <th scope="col" className="py-2 pr-3 font-medium">Source</th>
                <th scope="col" className="py-2 pr-3 font-medium">Priority</th>
                <th scope="col" className="py-2 pr-3 font-medium">Band</th>
                <th scope="col" className="py-2 pr-3 font-medium">Contact</th>
                <th scope="col" className="py-2 pr-3 font-medium">Vehicle interest</th>
                <th scope="col" className="py-2 font-medium">Last contact</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {filteredLeads.map((lead) => (
                <tr key={lead.id} className="align-top">
                  <td className="py-2 pr-3">
                    <button
                      type="button"
                      onClick={() => onSelectLead?.(lead.id)}
                      className="max-w-[160px] truncate text-left font-medium text-neutral-900 hover:underline focus:underline focus:outline-none"
                      title={lead.fullName}
                    >
                      {orPlaceholder(lead.fullName)}
                    </button>
                    <p className="text-xs text-neutral-400">#{lead.id}</p>
                  </td>
                  <td className="py-2 pr-3 text-neutral-700">{formatStatusLabel(lead.status)}</td>
                  <td className="py-2 pr-3 text-neutral-700">{formatSourceLabel(lead.source)}</td>
                  <td className="py-2 pr-3 tabular-nums text-neutral-900">
                    {orPlaceholder(lead.priority?.total ?? null)}
                  </td>
                  <td className="py-2 pr-3">
                    {lead.priority ? <PriorityBadge band={lead.priority.band} /> : PLACEHOLDER}
                  </td>
                  <td className="py-2 pr-3 text-neutral-700">{formatContact(lead.contact)}</td>
                  <td
                    className="max-w-[180px] truncate py-2 pr-3 text-neutral-700"
                    title={lead.raw.vehicleInterest}
                  >
                    {orPlaceholder(lead.raw.vehicleInterest)}
                  </td>
                  <td className="py-2 text-neutral-700">{formatDate(lead.lastContact)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
