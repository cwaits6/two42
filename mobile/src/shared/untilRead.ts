import type { Loaded } from "./useReads";

/**
 * What a page about one thing shows when it finds that thing inside a longer kept read. A copy from an
 * earlier opening can't say something is missing, since it may have been added after: until a read of
 * this opening lands the page is loading, and a read that failed shows as failed.
 */
export function untilRead<T>(
  { state, confirmed, stale }: { state: Loaded<T>; confirmed: boolean; stale: string | null },
  missing: (data: T) => boolean,
): Loaded<T> {
  if (state.status !== "ready" || confirmed || !missing(state.data)) return state;
  return stale === null ? { status: "loading" } : { status: "failed", reference: stale };
}
