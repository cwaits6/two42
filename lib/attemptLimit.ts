/**
 * Sliding-window attempt counter held in this server instance's memory.
 * Counts are per instance and reset on a cold start, so it slows one source
 * hitting one instance; a limit shared across instances needs a table.
 */
export interface AttemptLimiter {
  /** Records an attempt for `key`; false when the window is already full. */
  take(key: string, now?: number): boolean;
}

export function createAttemptLimiter({
  limit,
  windowMs,
  maxKeys = 10_000,
}: {
  limit: number;
  windowMs: number;
  maxKeys?: number;
}): AttemptLimiter {
  const attempts = new Map<string, number[]>();

  function evict(now: number) {
    for (const [key, times] of attempts) {
      if (times[times.length - 1] <= now - windowMs) attempts.delete(key);
    }
    // Map iteration follows insertion order, so the first key is the least recently used.
    while (attempts.size >= maxKeys) {
      const oldest = attempts.keys().next().value;
      if (oldest === undefined) break;
      attempts.delete(oldest);
    }
  }

  return {
    take(key, now = Date.now()) {
      const recent = (attempts.get(key) ?? []).filter((t) => t > now - windowMs);
      // Re-inserting moves the key to the end of the eviction order, so a
      // flood of new keys cannot evict a key that is still in use.
      attempts.delete(key);
      if (recent.length >= limit) {
        attempts.set(key, recent);
        return false;
      }
      if (attempts.size >= maxKeys) evict(now);
      recent.push(now);
      attempts.set(key, recent);
      return true;
    },
  };
}

/**
 * The caller's network address as the hosting platform reports it. Trusts
 * the first `X-Forwarded-For` entry, so the ingress must overwrite that header
 * (Vercel does). Never log or store it; it only keys an in-memory counter.
 */
export function clientAddress(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  if (forwarded) return forwarded;
  return request.headers.get("x-real-ip")?.trim() || "unknown";
}
