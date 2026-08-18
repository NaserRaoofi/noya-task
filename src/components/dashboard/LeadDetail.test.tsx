// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { DuplicateCandidate, Lead } from "@/types/domain";
import { LeadDetail } from "./LeadDetail";

afterEach(() => {
  cleanup();
});

function baseLead(overrides: Partial<Lead> & { id: string }): Lead {
  return {
    fullName: "Test Lead",
    raw: {
      leadId: overrides.id,
      dateCreated: "23-11-2025",
      fullName: "Test Lead",
      phone: "+972-51-1538552",
      email: "test@example.com",
      source: "Website",
      vehicleInterest: "Toyota Corolla",
      budget: "55000",
      tradeIn: "no",
      status: "COLD",
      lastContact: "2026-02-13",
      salesNotes: "buying 3 vans for his delivery business!!",
    },
    createdAt: { raw: "23-11-2025", parsed: "2025-11-23", confidence: "high" },
    lastContact: { raw: "2026-02-13", parsed: "2026-02-13", confidence: "high" },
    contact: { phoneE164: "+972511538552", phoneValid: true, email: "test@example.com", emailValid: true },
    source: "website",
    status: "cold",
    deal: { budgetAmount: 55000, budgetType: "exact", hasTradeIn: false, tradeInDescription: null, vehicleInterestType: "specific_model" },
    ai: null,
    priority: {
      total: 95,
      band: "high",
      breakdown: [
        { factor: "Urgency signal", points: 30, reason: "Fleet purchase pending, no follow-up yet." },
        { factor: "Dealership process failure (hidden opportunity)", points: 20, reason: "The note indicates the dealership dropped the ball." },
        { factor: "Price objection", points: -5, reason: "Customer indicated the price is a sticking point." },
      ],
    },
    quality: { isJunk: false, junkReason: null, dateConfidenceIssues: [], missingContactInfo: false },
    duplicateOf: null,
    ...overrides,
  };
}

const AI_ENRICHMENT: NonNullable<Lead["ai"]> = {
  language: "en",
  noteTranslation: null,
  intentCategory: "fleet_inquiry",
  urgency: { flag: true, reason: "Fleet purchase pending" },
  priceSensitivity: "flexible",
  decisionMakerNote: "Spouse present, but customer decides.",
  dealType: "fleet_b2b",
  competitorMention: { name: "Rev Motors", price: 31200 },
  processFailureFlag: true,
  loyaltySignal: true,
  statusContradiction: { flag: true, explanation: "Cold status but active fleet inquiry with no follow-up." },
  rationale: "Fleet inquiry, no follow-up recorded.",
};

const OTHER_LEAD: Lead = baseLead({ id: "L-OTHER", fullName: "Jennifer Abutbul" });

const DUPLICATE_CANDIDATE: DuplicateCandidate = {
  leadIdA: "L-1",
  leadIdB: "L-OTHER",
  confidence: "high",
  matchedOn: ["phone", "name"],
  evidence: "same phone number",
};

describe("LeadDetail — header (score/band rendering)", () => {
  it("renders name, ID, status, source, priority total and band exactly from the lead", () => {
    const lead = baseLead({ id: "L-1", fullName: "Viktor Osei", status: "cold", source: "website" });
    render(<LeadDetail lead={lead} allLeads={[lead]} duplicates={[]} onClose={vi.fn()} />);

    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "Viktor Osei" })).toBeTruthy();
    // Header subline: "#L-1 · Cold · Website" — checked as one string since
    // "Cold"/"Website" also legitimately appear elsewhere in the panel (the
    // original-fields section).
    expect(within(dialog).getByText(/#L-1 · Cold · Website/)).toBeTruthy();
    expect(within(dialog).getByText("95")).toBeTruthy();
    expect(within(dialog).getByText("High")).toBeTruthy();
  });
});

describe("LeadDetail — priority breakdown", () => {
  it("renders every breakdown entry's factor, reason, and exact points — never recalculated", () => {
    const lead = baseLead({ id: "L-1" });
    render(<LeadDetail lead={lead} allLeads={[lead]} duplicates={[]} onClose={vi.fn()} />);

    const section = screen.getByText("Why this lead matters").closest("div") as HTMLElement;
    expect(within(section).getByText("Urgency signal")).toBeTruthy();
    expect(within(section).getByText("+30")).toBeTruthy();
    expect(within(section).getByText("Fleet purchase pending, no follow-up yet.")).toBeTruthy();

    expect(within(section).getByText("Dealership process failure (hidden opportunity)")).toBeTruthy();
    expect(within(section).getByText("+20")).toBeTruthy();

    expect(within(section).getByText("Price objection")).toBeTruthy();
    expect(within(section).getByText("-5")).toBeTruthy();
  });
});

describe("LeadDetail — status contradiction", () => {
  it("shows a prominent warning with CRM status and explanation when flag is true", () => {
    const lead = baseLead({ id: "L-1", status: "cold", ai: AI_ENRICHMENT });
    render(<LeadDetail lead={lead} allLeads={[lead]} duplicates={[]} onClose={vi.fn()} />);

    const alert = screen.getByRole("alert");
    expect(within(alert).getByText(/status contradiction detected/i)).toBeTruthy();
    expect(alert.textContent).toContain("CRM status: Cold");
    expect(within(alert).getByText(/Cold status but active fleet inquiry/)).toBeTruthy();
  });

  it("does not render a warning when the flag is false", () => {
    const lead = baseLead({
      id: "L-1",
      ai: { ...AI_ENRICHMENT, statusContradiction: { flag: false, explanation: null } },
    });
    render(<LeadDetail lead={lead} allLeads={[lead]} duplicates={[]} onClose={vi.fn()} />);

    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("LeadDetail — AI insight", () => {
  it("renders no AI section when lead.ai is null", () => {
    const lead = baseLead({ id: "L-1", ai: null });
    render(<LeadDetail lead={lead} allLeads={[lead]} duplicates={[]} onClose={vi.fn()} />);

    expect(screen.queryByText("AI insight")).toBeNull();
  });

  it("renders every populated AI field exactly as provided, with no fabricated content", () => {
    const lead = baseLead({ id: "L-1", ai: AI_ENRICHMENT });
    render(<LeadDetail lead={lead} allLeads={[lead]} duplicates={[]} onClose={vi.fn()} />);

    const section = screen.getByText("AI insight").closest("div") as HTMLElement;
    expect(within(section).getByText("fleet_inquiry")).toBeTruthy();
    expect(within(section).getByText(/Fleet purchase pending/)).toBeTruthy();
    expect(within(section).getByText("Fleet / B2B")).toBeTruthy();
    expect(within(section).getByText(/Rev Motors/)).toBeTruthy();
    expect(within(section).getByText(/31,200/)).toBeTruthy();
    expect(within(section).getByText("Flexible")).toBeTruthy();
    expect(within(section).getByText("Spouse present, but customer decides.")).toBeTruthy();
    expect(within(section).getByText("English")).toBeTruthy();
    expect(within(section).getByText("Fleet inquiry, no follow-up recorded.")).toBeTruthy();
  });

  it("only shows a translation row when noteTranslation is present", () => {
    const withoutTranslation = baseLead({ id: "L-1", ai: AI_ENRICHMENT });
    const { unmount } = render(
      <LeadDetail lead={withoutTranslation} allLeads={[withoutTranslation]} duplicates={[]} onClose={vi.fn()} />,
    );
    expect(screen.queryByText("Translation")).toBeNull();
    unmount();

    const withTranslation = baseLead({
      id: "L-2",
      ai: { ...AI_ENRICHMENT, language: "he", noteTranslation: "Needs a car by July." },
    });
    render(<LeadDetail lead={withTranslation} allLeads={[withTranslation]} duplicates={[]} onClose={vi.fn()} />);
    expect(screen.getByText("Translation")).toBeTruthy();
    expect(screen.getByText("Needs a car by July.")).toBeTruthy();
  });
});

describe("LeadDetail — contact and deal information", () => {
  it("shows a placeholder for invalid/missing phone and email instead of fabricating a value", () => {
    const lead = baseLead({
      id: "L-1",
      contact: { phoneE164: null, phoneValid: false, email: null, emailValid: false },
    });
    render(<LeadDetail lead={lead} allLeads={[lead]} duplicates={[]} onClose={vi.fn()} />);

    const phoneRow = screen.getByText("Phone").closest("div") as HTMLElement;
    const emailRow = screen.getByText("Email").closest("div") as HTMLElement;
    expect(within(phoneRow).getByText("—")).toBeTruthy();
    expect(within(emailRow).getByText("—")).toBeTruthy();
  });

  it("shows the existing normalized deal fields (vehicle interest, budget, budget type, trade-in)", () => {
    const lead = baseLead({
      id: "L-1",
      deal: { budgetAmount: 45000, budgetType: "approx", hasTradeIn: true, tradeInDescription: "2018 Civic 80k mi", vehicleInterestType: "specific_model" },
    });
    render(<LeadDetail lead={lead} allLeads={[lead]} duplicates={[]} onClose={vi.fn()} />);

    expect(screen.getByText("$45,000")).toBeTruthy();
    expect(screen.getByText("Approximate")).toBeTruthy();
    expect(screen.getByText(/2018 Civic 80k mi/)).toBeTruthy();
  });

  it("preserves the original raw sales notes text exactly", () => {
    const notes = "wants Tucson hybrid ASAP, trade-in 2019 Mazda3 60k miles, said 'ready to sign this week'";
    const lead = baseLead({ id: "L-1", raw: { ...baseLead({ id: "L-1" }).raw, salesNotes: notes } });
    render(<LeadDetail lead={lead} allLeads={[lead]} duplicates={[]} onClose={vi.fn()} />);

    expect(screen.getByText(notes)).toBeTruthy();
  });
});

describe("LeadDetail — data quality", () => {
  it("shows junk status/reason, missing contact info, and date confidence issues from existing quality flags", () => {
    const lead = baseLead({
      id: "L-1",
      quality: {
        isJunk: true,
        junkReason: 'placeholder name ("Test Test")',
        dateConfidenceIssues: ['date_created is ambiguous (raw: "09-03-2026")'],
        missingContactInfo: true,
      },
    });
    render(<LeadDetail lead={lead} allLeads={[lead]} duplicates={[]} onClose={vi.fn()} />);

    const section = screen.getByText("Data quality").closest("div") as HTMLElement;
    expect(within(section).getByText('placeholder name ("Test Test")')).toBeTruthy();
    expect(within(section).getByText(/date_created is ambiguous/)).toBeTruthy();
    // "Yes" appears twice (junk + missing contact) — both are expected.
    expect(within(section).getAllByText("Yes").length).toBe(2);
  });

  it("does not show a junk reason row when the lead is not junk", () => {
    const lead = baseLead({ id: "L-1", quality: { isJunk: false, junkReason: null, dateConfidenceIssues: [], missingContactInfo: false } });
    render(<LeadDetail lead={lead} allLeads={[lead]} duplicates={[]} onClose={vi.fn()} />);

    expect(screen.queryByText("Junk reason")).toBeNull();
  });
});

describe("LeadDetail — duplicate information", () => {
  it("shows the other lead's name, ID, confidence, and matchedOn when this lead has a candidate", () => {
    const lead = baseLead({ id: "L-1" });
    render(
      <LeadDetail
        lead={lead}
        allLeads={[lead, OTHER_LEAD]}
        duplicates={[DUPLICATE_CANDIDATE]}
        onClose={vi.fn()}
      />,
    );

    const section = screen.getByText("Possible duplicates").closest("div") as HTMLElement;
    expect(within(section).getByText(/Jennifer Abutbul/)).toBeTruthy();
    expect(within(section).getByText(/#L-OTHER/)).toBeTruthy();
    expect(within(section).getByText(/High confidence/)).toBeTruthy();
    expect(within(section).getByText(/phone, name/)).toBeTruthy();
  });

  it("does not render a duplicates section when this lead has no candidates", () => {
    const lead = baseLead({ id: "L-1" });
    render(<LeadDetail lead={lead} allLeads={[lead]} duplicates={[]} onClose={vi.fn()} />);

    expect(screen.queryByText("Possible duplicates")).toBeNull();
  });
});

describe("LeadDetail — closing", () => {
  it("calls onClose when the close button is clicked", () => {
    const onClose = vi.fn();
    const lead = baseLead({ id: "L-1" });
    render(<LeadDetail lead={lead} allLeads={[lead]} duplicates={[]} onClose={onClose} />);

    fireEvent.click(screen.getByRole("button", { name: /close lead detail/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("calls onClose when clicking the backdrop", () => {
    const onClose = vi.fn();
    const lead = baseLead({ id: "L-1" });
    const { container } = render(<LeadDetail lead={lead} allLeads={[lead]} duplicates={[]} onClose={onClose} />);

    fireEvent.click(container.firstElementChild as HTMLElement);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("calls onClose when the Escape key is pressed", () => {
    const onClose = vi.fn();
    const lead = baseLead({ id: "L-1" });
    render(<LeadDetail lead={lead} allLeads={[lead]} duplicates={[]} onClose={onClose} />);

    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("does not close when clicking inside the panel", () => {
    const onClose = vi.fn();
    const lead = baseLead({ id: "L-1" });
    render(<LeadDetail lead={lead} allLeads={[lead]} duplicates={[]} onClose={onClose} />);

    fireEvent.click(screen.getByRole("dialog"));
    expect(onClose).not.toHaveBeenCalled();
  });
});
