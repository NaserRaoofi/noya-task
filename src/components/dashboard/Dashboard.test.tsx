// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { DuplicateCandidate, Lead, PriorityScore, ProcessResult } from "@/types/domain";
import { Dashboard } from "./Dashboard";

afterEach(() => {
  cleanup();
});

function makeLead(overrides: Partial<Lead> & { id: string }): Lead {
  return {
    fullName: "Test Lead",
    raw: {
      leadId: overrides.id,
      dateCreated: "",
      fullName: "Test Lead",
      phone: "",
      email: "",
      source: "",
      vehicleInterest: "",
      budget: "",
      tradeIn: "",
      status: "",
      lastContact: "",
      salesNotes: "",
    },
    createdAt: { raw: "", parsed: null, confidence: "unparseable" },
    lastContact: { raw: "", parsed: null, confidence: "unparseable" },
    contact: { phoneE164: null, phoneValid: false, email: null, emailValid: false },
    source: "website",
    status: "new",
    deal: { budgetAmount: null, budgetType: null, hasTradeIn: false, tradeInDescription: null, vehicleInterestType: "unknown" },
    ai: null,
    priority: { total: 50, band: "medium", breakdown: [] },
    quality: { isJunk: false, junkReason: null, dateConfidenceIssues: [], missingContactInfo: false },
    duplicateOf: null,
    ...overrides,
  };
}

function priority(total: number, band: PriorityScore["band"], breakdown: PriorityScore["breakdown"] = []): PriorityScore {
  return { total, band, breakdown };
}

// A small, deliberately varied fixture: one high-priority contradiction
// lead, one ordinary medium lead, one junk record, one lead missing all
// contact info, one lead with a malformed email + date issue, and one
// low-priority lead sharing a duplicate pair with the medium lead.
const LEADS: Lead[] = [
  makeLead({
    id: "L-HIGH",
    fullName: "Viktor Osei",
    status: "cold",
    source: "website",
    contact: { phoneE164: "+972511538552", phoneValid: true, email: "viktor@example.com", emailValid: true },
    raw: { leadId: "L-HIGH", dateCreated: "", fullName: "Viktor Osei", phone: "", email: "", source: "Website", vehicleInterest: "Toyota Corolla", budget: "", tradeIn: "", status: "", lastContact: "", salesNotes: "" },
    ai: {
      language: "en",
      noteTranslation: null,
      intentCategory: "fleet_inquiry",
      urgency: { flag: true, reason: "Fleet purchase pending" },
      priceSensitivity: "flexible",
      decisionMakerNote: null,
      dealType: "fleet_b2b",
      competitorMention: null,
      processFailureFlag: true,
      loyaltySignal: false,
      statusContradiction: { flag: true, explanation: "Cold status but active fleet inquiry with no follow-up." },
      rationale: "Fleet inquiry, no follow-up.",
    },
    priority: priority(95, "high", [
      { factor: "Urgency signal", points: 30, reason: "Fleet purchase pending" },
      { factor: "Status contradicts the note (hidden opportunity)", points: 25, reason: "Cold status but active fleet inquiry." },
    ]),
  }),
  makeLead({
    id: "L-MED",
    fullName: "Jen Abutbul",
    status: "new",
    source: "facebook",
    contact: { phoneE164: "+12396814644", phoneValid: true, email: null, emailValid: false },
    raw: { leadId: "L-MED", dateCreated: "", fullName: "Jen Abutbul", phone: "", email: "", source: "facebook", vehicleInterest: "Toyota Camry", budget: "", tradeIn: "", status: "", lastContact: "2026-01-01", salesNotes: "" },
    lastContact: { raw: "2026-01-01", parsed: "2026-01-01", confidence: "high" },
    priority: priority(48, "medium"),
  }),
  makeLead({
    id: "L-JUNK",
    fullName: "Test Test",
    status: "new",
    quality: { isJunk: true, junkReason: "placeholder name; placeholder email domain", dateConfidenceIssues: [], missingContactInfo: false },
    priority: priority(0, "low", [{ factor: "Flagged as junk/test record", points: 0, reason: "placeholder name; placeholder email domain" }]),
  }),
  makeLead({
    id: "L-NOCONTACT",
    fullName: "", // deliberately blank to test placeholder rendering
    status: "no_answer",
    raw: { leadId: "L-NOCONTACT", dateCreated: "", fullName: "", phone: "", email: "", source: "", vehicleInterest: "", budget: "", tradeIn: "", status: "", lastContact: "", salesNotes: "" },
    contact: { phoneE164: null, phoneValid: false, email: null, emailValid: false },
    quality: { isJunk: false, junkReason: null, dateConfidenceIssues: [], missingContactInfo: true },
    priority: priority(12, "low"),
  }),
  makeLead({
    id: "L-QUALITY",
    fullName: "Avi Martinez",
    status: "cold",
    contact: { phoneE164: "+972511387572", phoneValid: true, email: "avimartinezgmail.com", emailValid: false },
    quality: { isJunk: false, junkReason: null, dateConfidenceIssues: ["date_created is ambiguous (raw: \"09-03-2026\")"], missingContactInfo: false },
    priority: priority(40, "medium"),
  }),
  makeLead({
    id: "L-DUP",
    fullName: "Jennifer Abutbul",
    status: "contacted",
    priority: priority(20, "low"),
  }),
];

const DUPLICATES: DuplicateCandidate[] = [
  {
    leadIdA: "L-MED",
    leadIdB: "L-DUP",
    confidence: "high",
    matchedOn: ["phone", "name"],
    evidence: 'same phone number (+12396814644); similar name ("Jen Abutbul" vs "Jennifer Abutbul")',
  },
];

const RESULT: ProcessResult = {
  leads: LEADS,
  duplicates: DUPLICATES,
  summary: {
    totalRows: LEADS.length,
    junkFiltered: 1,
    duplicatePairs: 1,
    contradictions: 1,
    unparseableDates: 0,
    malformedEmails: 1,
  },
};

describe("Dashboard — KPI summary", () => {
  it("derives every KPI number from ProcessResult rather than hardcoding it", () => {
    render(<Dashboard result={RESULT} />);

    const summary = screen.getByRole("region", { name: /summary/i });
    const within_ = within(summary);

    expect(within_.getByText("Total leads").nextSibling?.textContent).toBe("6");
    expect(within_.getByText("High priority").nextSibling?.textContent).toBe("1");
    expect(within_.getByText("Medium priority").nextSibling?.textContent).toBe("2");
    expect(within_.getByText("Low priority").nextSibling?.textContent).toBe("3");
    expect(within_.getByText("Junk/test records").nextSibling?.textContent).toBe("1");
    expect(within_.getByText("Duplicate pairs").nextSibling?.textContent).toBe("1");
    expect(within_.getByText("Contradictions").nextSibling?.textContent).toBe("1");
    // Data-quality issues: L-JUNK (isJunk), L-NOCONTACT (missingContactInfo),
    // L-QUALITY (malformed email + date issue) = 3 distinct leads.
    expect(within_.getByText("Data-quality issues").nextSibling?.textContent).toBe("3");
  });
});

describe("Dashboard — Attention now", () => {
  it("sorts by priority.total descending and shows the top leads first", () => {
    render(<Dashboard result={RESULT} />);

    const section = screen.getByRole("region", { name: /attention now/i });
    const names = within(section)
      .getAllByRole("listitem")
      .map((item) => item.textContent);

    // Highest score (95) must appear before the next-highest (48), etc.
    const highIndex = names.findIndex((text) => text?.includes("Viktor Osei"));
    const medIndex = names.findIndex((text) => text?.includes("Jen Abutbul"));
    expect(highIndex).toBeGreaterThanOrEqual(0);
    expect(highIndex).toBeLessThan(medIndex);
  });
});

describe("Dashboard — Contradictions", () => {
  it("shows only leads with ai.statusContradiction.flag === true", () => {
    render(<Dashboard result={RESULT} />);

    const section = screen.getByRole("region", { name: /status contradictions/i });
    expect(within(section).getByText(/Viktor Osei/)).toBeTruthy();
    expect(within(section).queryByText(/Jen Abutbul/)).toBeNull();
  });

  it("renders an empty state when no lead has a contradiction", () => {
    const noContradictions: ProcessResult = {
      ...RESULT,
      leads: RESULT.leads.map((lead) => ({ ...lead, ai: null })),
    };
    render(<Dashboard result={noContradictions} />);

    const section = screen.getByRole("region", { name: /status contradictions/i });
    expect(within(section).getByText(/no status contradictions/i)).toBeTruthy();
  });
});

describe("Dashboard — Duplicates", () => {
  it("renders exactly the candidates from ProcessResult.duplicates, with names, confidence, and matchedOn", () => {
    render(<Dashboard result={RESULT} />);

    const section = screen.getByRole("region", { name: /possible duplicates/i });
    expect(within(section).getByText(/Jen Abutbul/)).toBeTruthy();
    expect(within(section).getByText(/Jennifer Abutbul/)).toBeTruthy();
    expect(within(section).getByText(/high confidence/i)).toBeTruthy();
    expect(within(section).getByText(/Phone, Name/)).toBeTruthy();
  });

  it("shows an empty state when there are no duplicate candidates", () => {
    render(<Dashboard result={{ ...RESULT, duplicates: [] }} />);

    const section = screen.getByRole("region", { name: /possible duplicates/i });
    expect(within(section).getByText(/no possible duplicates/i)).toBeTruthy();
  });
});

describe("Dashboard — Data quality", () => {
  it("lists junk records, missing contact info, and malformed emails from the existing quality flags", () => {
    render(<Dashboard result={RESULT} />);

    const section = screen.getByRole("region", { name: /data quality/i });
    const text = within(section);
    expect(text.getByText(/Test Test/)).toBeTruthy(); // junk
    expect(text.getByText(/avimartinezgmail\.com/)).toBeTruthy(); // malformed email
    expect(
      text.getByText((_content, element) => element?.textContent === "Missing contact information (1)"),
    ).toBeTruthy();
  });
});

describe("Dashboard — All leads table: missing values", () => {
  it("renders a neutral placeholder for a lead with a blank name instead of an empty cell", () => {
    render(<Dashboard result={RESULT} />);

    const table = screen.getByRole("table");
    const row = within(table).getByText("#L-NOCONTACT").closest("tr");
    expect(row).not.toBeNull();
    // Several cells for this lead (name, contact, vehicle interest) are all
    // legitimately blank, so more than one placeholder is expected in the row.
    expect(within(row as HTMLElement).getAllByText("—").length).toBeGreaterThan(0);
  });
});

describe("Dashboard — All leads table: search", () => {
  it("filters leads by name", () => {
    render(<Dashboard result={RESULT} />);

    fireEvent.change(screen.getByLabelText(/search/i), { target: { value: "Viktor" } });

    const table = screen.getByRole("table");
    expect(within(table).getByText(/Viktor Osei/)).toBeTruthy();
    expect(within(table).queryByText(/Jen Abutbul/)).toBeNull();
  });

  it("filters leads by lead ID", () => {
    render(<Dashboard result={RESULT} />);

    fireEvent.change(screen.getByLabelText(/search/i), { target: { value: "L-JUNK" } });

    const table = screen.getByRole("table");
    expect(within(table).getByText("#L-JUNK")).toBeTruthy();
    expect(within(table).queryByText(/Viktor Osei/)).toBeNull();
  });

  it("shows an empty state and lets the user clear filters when a search matches nothing", () => {
    render(<Dashboard result={RESULT} />);

    fireEvent.change(screen.getByLabelText(/search/i), { target: { value: "nobody-matches-this" } });

    expect(screen.getByText(/no leads match your filters/i)).toBeTruthy();
    // Two "Clear filters" affordances exist once the empty state is showing
    // (the filter bar's and the empty state's own) — either one works.
    const [clearButton] = screen.getAllByRole("button", { name: /clear filters/i });
    fireEvent.click(clearButton);
    expect(screen.getByRole("table")).toBeTruthy();
  });
});

describe("Dashboard — All leads table: priority filter", () => {
  it("shows only leads in the selected priority band", () => {
    render(<Dashboard result={RESULT} />);

    fireEvent.change(screen.getByLabelText(/^priority$/i), { target: { value: "high" } });

    const table = screen.getByRole("table");
    expect(within(table).getAllByRole("row")).toHaveLength(2); // header + 1 high-priority lead
    expect(within(table).getByText(/Viktor Osei/)).toBeTruthy();
  });
});

describe("Dashboard — All leads table: status filter", () => {
  it("shows only leads with the selected canonical status", () => {
    render(<Dashboard result={RESULT} />);

    fireEvent.change(screen.getByLabelText(/^status$/i), { target: { value: "cold" } });

    const table = screen.getByRole("table");
    expect(within(table).getByText(/Viktor Osei/)).toBeTruthy();
    expect(within(table).getByText(/Avi Martinez/)).toBeTruthy();
    expect(within(table).queryByText(/Jen Abutbul/)).toBeNull();
  });
});

describe("Dashboard — Lead Detail navigation (STEP 10)", () => {
  it("opens the detail panel for a lead selected from Attention Now", () => {
    render(<Dashboard result={RESULT} />);

    const attentionSection = screen.getByRole("region", { name: /attention now/i });
    fireEvent.click(within(attentionSection).getByText(/Viktor Osei/));

    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "Viktor Osei" })).toBeTruthy();
    expect(within(dialog).getByText("Why this lead matters")).toBeTruthy();
  });

  it("opens the detail panel for a lead selected from All Leads", () => {
    render(<Dashboard result={RESULT} />);

    const table = screen.getByRole("table");
    fireEvent.click(within(table).getByText("Jen Abutbul"));

    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "Jen Abutbul" })).toBeTruthy();
  });

  it("closes back to the dashboard without losing All Leads' current search/filter state", () => {
    render(<Dashboard result={RESULT} />);

    // Apply a filter first.
    fireEvent.change(screen.getByLabelText(/search/i), { target: { value: "Viktor" } });
    const table = screen.getByRole("table");
    expect(within(table).queryByText(/Jen Abutbul/)).toBeNull();

    // Open and close a lead's detail panel.
    fireEvent.click(within(table).getByText("Viktor Osei"));
    expect(screen.getByRole("dialog")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /close lead detail/i }));
    expect(screen.queryByRole("dialog")).toBeNull();

    // The search filter (and the search box's value) must still be applied.
    expect(screen.getByLabelText(/search/i)).toHaveProperty("value", "Viktor");
    const tableAfterClose = screen.getByRole("table");
    expect(within(tableAfterClose).getByText(/Viktor Osei/)).toBeTruthy();
    expect(within(tableAfterClose).queryByText(/Jen Abutbul/)).toBeNull();
  });
});
