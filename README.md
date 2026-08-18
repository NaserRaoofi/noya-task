# Dealership Lead Intelligence — AI Sales Command Center

A take-home prototype that helps a dealership sales manager identify which
leads deserve attention next, explain why, and surface hidden opportunities
or data problems in a messy `dealership_leads.csv` export.

This is a **single-session prototype**: no authentication, no database, no
CRM integration, no multi-user support, no external write-back, no
background jobs or queues. One CSV upload produces one enriched dashboard
for the duration of the browser session.

## What it does

1. A manager uploads `dealership_leads.csv`.
2. The app runs it through a processing pipeline (see below) to normalize
   messy fields, flag junk/test records, surface possible duplicate leads,
   extract semantic signals from free-text sales notes, and compute an
   explainable priority score per lead.
3. The manager reviews a dashboard organized around what needs attention
   first, why, and what's wrong with the underlying data — rather than a
   raw table of 200+ rows.

## Planned processing pipeline

Implemented incrementally in later steps. Runs server-side in
`POST /api/process` on the uploaded CSV text:

1. **CSV parsing** (`src/lib/csv`) — parse the uploaded file into raw rows.
2. **Deterministic normalization** (`src/lib/normalization`) — resolve the
   CSV's mixed date formats (ISO / `DD-MM-YYYY` / `MM/DD/YYYY` / relative
   text), normalize phone numbers and emails, canonicalize `source` and
   `status`, and parse `Budget` / `trade_in` / `vehicle_interest` into
   typed fields. Pure code, no AI.
3. **Data quality checks** (`src/lib/quality`) — flag junk/test records
   (placeholder names, `test.com` emails, near-empty rows) and malformed
   contact info or unparseable dates. Flagged records are excluded from
   scoring but never hidden — they stay visible in a data-quality panel.
4. **Duplicate detection** (`src/lib/duplicates`) — match leads on
   normalized phone, normalized email, and fuzzy name similarity. Produces
   candidate pairs for manual review; **leads are never merged
   automatically**.
5. **AI enrichment** (`src/lib/enrichment`) — for sales notes that don't
   match a known recurring canned phrase, use an LLM to extract urgency,
   price sensitivity, decision-maker context, competitor mentions, and
   whether the note contradicts the lead's structured `status`. Every
   AI-derived field carries a concise, human-readable rationale.
6. **Priority scoring** (`src/lib/scoring`) — combine normalized fields and
   AI enrichment into an explainable, additive **operational priority
   score** — explicitly *not* a probability of conversion, since the
   dataset has no labeled outcomes to train or validate one against.

The dashboard and lead-detail UI consuming `ProcessResult` are built after
the pipeline exists.

## Out of scope

- Authentication or multi-user support
- A database or any persistence beyond the current browser session
- CRM integration or any write-back to an external system
- Background jobs or queues
- Automated outbound contact (auto-email/SMS/dialing)
- An ML-trained conversion-probability model (no labeled outcomes exist in
  this dataset)
- Automatic duplicate merging
- Multi-file ingestion or re-upload diffing
- Full UI internationalization/RTL support (non-English notes are handled
  as data — translated and flagged — not as a UI localization target)

## Running locally

Requires Node.js 20+ and npm.

```bash
npm install
npm run dev
```

Then open [http://localhost:3000](http://localhost:3000).

Other useful commands:

```bash
npm run build   # production build (also type-checks)
npm run lint    # ESLint
npm test        # Vitest (no live API calls — the Anthropic SDK is mocked)
```

## Environment variables

AI enrichment (`src/lib/enrichment`) needs an Anthropic API key. Copy
`.env.example` to `.env.local` (gitignored — never commit a real key) and
fill it in:

```bash
ANTHROPIC_API_KEY=your_key_here   # required — server-only, never exposed to the browser
ANTHROPIC_MODEL=claude-sonnet-5   # optional — this is the default if unset
```

Everything else (CSV parsing, normalization, quality checks, duplicate
detection) runs with no external calls and needs no configuration.

## Project structure

```
src/
  app/
    api/
      process/route.ts   # POST /api/process — pipeline entry point (stub)
    page.tsx              # landing/upload page
    layout.tsx
    globals.css
  components/              # UI components (CsvUploadForm, etc.)
  lib/
    csv/                   # CSV parsing
    normalization/         # deterministic field normalization
    quality/                # junk/test detection, data-quality flags
    duplicates/             # duplicate-candidate matching
    enrichment/              # LLM-based note enrichment
    scoring/                 # priority scoring
  types/                    # shared domain model (RawLeadRow, Lead, ...)
  utils/                     # small framework-agnostic helpers
```
