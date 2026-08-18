/**
 * Maps over `items` with at most `limit` calls to `fn` in flight at once —
 * a small worker-pool, not a queue/job system. Results are returned in the
 * same order as `items` regardless of completion order.
 *
 * Exists so the AI enrichment stage never fires hundreds of concurrent
 * Anthropic calls at once (STEP 8 requirement), without pulling in a
 * dependency (e.g. p-limit) for what a ~15-line loop already does.
 */
export async function mapWithConcurrencyLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let nextIndex = 0;

  async function worker(): Promise<void> {
    while (nextIndex < items.length) {
      const currentIndex = nextIndex++;
      results[currentIndex] = await fn(items[currentIndex], currentIndex);
    }
  }

  const workerCount = Math.max(1, Math.min(limit, items.length));
  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  return results;
}
