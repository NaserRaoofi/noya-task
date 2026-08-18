import { CsvUploadForm } from "@/components/CsvUploadForm";

export default function Home() {
  return (
    <main className="min-h-screen bg-neutral-50">
      <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8">
        <header className="mb-8">
          <h1 className="text-2xl font-semibold tracking-tight text-neutral-900">
            Dealership Lead Intelligence
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-neutral-500">
            Upload a dealership lead export (CSV) to normalize, deduplicate,
            and prioritize leads for review.
          </p>
        </header>

        <CsvUploadForm />
      </div>
    </main>
  );
}
