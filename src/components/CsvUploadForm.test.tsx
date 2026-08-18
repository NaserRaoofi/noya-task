// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Lead, PriorityScore, ProcessResult } from "@/types/domain";
import { CsvUploadForm } from "./CsvUploadForm";

function makeFile(name = "dealership_leads.csv", content = "a,b\n1,2"): File {
  return new File([content], name, { type: "text/csv" });
}

function selectFile(file: File) {
  // Queried by id rather than label text: the label text itself changes to
  // the selected filename once a file is chosen, so it isn't stable across
  // repeated selections within a single test.
  const input = document.getElementById("csv-upload") as HTMLInputElement;
  fireEvent.change(input, { target: { files: [file] } });
}

/** A minimal but fully-typed Lead — only `priority.band` varies per fixture below. */
function makeLead(id: string, band: PriorityScore["band"], total: number): Lead {
  return {
    id,
    raw: {
      leadId: id,
      dateCreated: "",
      fullName: "",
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
    fullName: "",
    createdAt: { raw: "", parsed: null, confidence: "unparseable" },
    lastContact: { raw: "", parsed: null, confidence: "unparseable" },
    contact: { phoneE164: null, phoneValid: false, email: null, emailValid: false },
    source: "unknown",
    status: "unknown",
    deal: { budgetAmount: null, budgetType: null, hasTradeIn: false, tradeInDescription: null, vehicleInterestType: "unknown" },
    ai: null,
    priority: { total, band, breakdown: [] },
    quality: { isJunk: false, junkReason: null, dateConfidenceIssues: [], missingContactInfo: false },
    duplicateOf: null,
  };
}

const SAMPLE_RESULT: ProcessResult = {
  leads: [
    makeLead("1", "high", 80),
    makeLead("2", "medium", 50),
    makeLead("3", "low", 10),
    makeLead("4", "low", 5),
  ],
  duplicates: [],
  summary: {
    totalRows: 4,
    junkFiltered: 1,
    duplicatePairs: 2,
    contradictions: 1,
    unparseableDates: 3,
    malformedEmails: 2,
  },
};

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn());
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("CsvUploadForm", () => {
  it("disables the submit button until a file is selected", () => {
    render(<CsvUploadForm />);

    expect(screen.getByRole("button", { name: /process leads/i })).toHaveProperty("disabled", true);
  });

  it("enables the submit button once a file is selected and shows its name", () => {
    render(<CsvUploadForm />);

    selectFile(makeFile("leads.csv"));

    expect(screen.getByText("leads.csv")).toBeTruthy();
    expect(screen.getByRole("button", { name: /process leads/i })).toHaveProperty("disabled", false);
  });

  it("1 & 2 & 3. submits the file as multipart/form-data under the 'file' field to POST /api/process", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => SAMPLE_RESULT,
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<CsvUploadForm />);
    selectFile(makeFile());
    fireEvent.click(screen.getByRole("button", { name: /process leads/i }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/process");
    expect(init.method).toBe("POST");
    const body = init.body as FormData;
    expect(body).toBeInstanceOf(FormData);
    expect(body.get("file")).toBeInstanceOf(File);
    expect((body.get("file") as File).name).toBe("dealership_leads.csv");
  });

  it("4. shows a loading state and prevents duplicate submissions while a request is in flight", async () => {
    let resolveFetch!: (value: unknown) => void;
    const fetchMock = vi.fn().mockReturnValue(
      new Promise((resolve) => {
        resolveFetch = resolve;
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    render(<CsvUploadForm />);
    selectFile(makeFile());
    const button = screen.getByRole("button", { name: /process leads/i });

    fireEvent.click(button);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /processing/i })).toHaveProperty("disabled", true),
    );

    // A second click while disabled must not trigger another request.
    fireEvent.click(screen.getByRole("button", { name: /processing/i }));
    expect(fetchMock).toHaveBeenCalledTimes(1);

    resolveFetch({ ok: true, json: async () => SAMPLE_RESULT });
    await waitFor(() => expect(screen.getByRole("heading", { name: /all leads/i })).toBeTruthy());
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("5. renders the dashboard on success (detailed dashboard content is covered in Dashboard.test.tsx)", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => SAMPLE_RESULT });
    vi.stubGlobal("fetch", fetchMock);

    render(<CsvUploadForm />);
    selectFile(makeFile());
    fireEvent.click(screen.getByRole("button", { name: /process leads/i }));

    await waitFor(() => expect(screen.getByRole("heading", { name: /all leads/i })).toBeTruthy());
    expect(screen.getByText("Total leads")).toBeTruthy();
    expect(screen.getByText("4")).toBeTruthy(); // total leads from SAMPLE_RESULT.summary.totalRows
  });

  it("6 & 7. shows the API's structured validation message on a CSV error response, not a generic one", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      json: async () => ({ error: "The CSV is missing required column(s): sales_notes.", code: "MISSING_COLUMNS" }),
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<CsvUploadForm />);
    selectFile(makeFile());
    fireEvent.click(screen.getByRole("button", { name: /process leads/i }));

    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe(
        "The CSV is missing required column(s): sales_notes.",
      ),
    );
  });

  it("6. falls back to a generic message when the error response has no structured body", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      json: async () => {
        throw new Error("not json");
      },
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<CsvUploadForm />);
    selectFile(makeFile());
    fireEvent.click(screen.getByRole("button", { name: /process leads/i }));

    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    expect(screen.getByRole("alert").textContent).toMatch(/went wrong/i);
  });

  it("shows a connection error message when the network request itself fails", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    vi.stubGlobal("fetch", fetchMock);

    render(<CsvUploadForm />);
    selectFile(makeFile());
    fireEvent.click(screen.getByRole("button", { name: /process leads/i }));

    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    expect(screen.getByRole("alert").textContent).toMatch(/could not reach the server/i);
  });

  it("never renders internal error details (e.g. a raw code) as the visible message", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      json: async () => ({ error: "Unexpected server error.", code: "INTERNAL_ERROR" }),
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<CsvUploadForm />);
    selectFile(makeFile());
    fireEvent.click(screen.getByRole("button", { name: /process leads/i }));

    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    expect(screen.getByRole("alert").textContent).not.toContain("INTERNAL_ERROR");
  });

  it("clears a previous error/result when a new file is selected", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      json: async () => ({ error: "Some error." }),
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<CsvUploadForm />);
    selectFile(makeFile());
    fireEvent.click(screen.getByRole("button", { name: /process leads/i }));
    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());

    selectFile(makeFile("other.csv"));

    expect(screen.queryByRole("alert")).toBeNull();
  });
});
