/**
 * Counts what a page does while it opens, for `npm run measure:pages`. Off in every other build:
 * EXPO_PUBLIC_MEASURE=1 turns it on, and app.config.ts refuses it for an EAS build.
 */
export const MEASURE = process.env.EXPO_PUBLIC_MEASURE === "1";

/** Added to each request: the database on the Mac answers sooner than one a member reaches. */
const DELAY_MS = Number(process.env.EXPO_PUBLIC_MEASURE_DELAY_MS ?? 60);

const nothing = () => {};

export function createMeasure(on: boolean) {
  const loading = new Map<number, string>();
  let started = 0;
  let requests = 0;
  let waiting = 0;
  let wrapped = false;
  return {
    /** A page began a read with nothing to show, or shows a loading state. Returns what to call once that has ended. */
    firstLoad(what = "A read"): () => void {
      if (!on) return nothing;
      const id = ++started;
      loading.set(id, what);
      return () => void loading.delete(id);
    },
    loading: () => loading.size,
    /** What each of those is, for a run that stops. */
    stillLoading: () => [...loading.values()],
    requests: () => requests,
    /** Whether every request asked for has been answered. */
    quiet: () => waiting === 0,
    /** Counts and delays every request from here on. */
    watchRequests(scope: { fetch: typeof fetch }, delayMs = DELAY_MS): void {
      if (!on || wrapped) return;
      wrapped = true;
      const real = scope.fetch.bind(scope);
      scope.fetch = async (...args: Parameters<typeof fetch>) => {
        requests += 1;
        waiting += 1;
        try {
          await new Promise((resolve) => setTimeout(resolve, delayMs));
          return await real(...args);
        } finally {
          waiting -= 1;
        }
      };
    },
  };
}

export const measure = createMeasure(MEASURE);
