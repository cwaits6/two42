import { describe, expect, it } from "vitest";
import { clientAddress, createAttemptLimiter } from "./attemptLimit";

describe("createAttemptLimiter", () => {
  it("allows the limit, then refuses within the window", () => {
    const limiter = createAttemptLimiter({ limit: 3, windowMs: 1000 });
    expect([1, 2, 3, 4].map(() => limiter.take("a", 0))).toEqual([true, true, true, false]);
  });

  it("counts each key on its own", () => {
    const limiter = createAttemptLimiter({ limit: 1, windowMs: 1000 });
    expect(limiter.take("a", 0)).toBe(true);
    expect(limiter.take("b", 0)).toBe(true);
    expect(limiter.take("a", 0)).toBe(false);
  });

  it("allows again once the window has passed", () => {
    const limiter = createAttemptLimiter({ limit: 1, windowMs: 1000 });
    expect(limiter.take("a", 0)).toBe(true);
    expect(limiter.take("a", 999)).toBe(false);
    expect(limiter.take("a", 1000)).toBe(true);
  });

  it("drops the oldest key when it holds the most keys allowed", () => {
    const limiter = createAttemptLimiter({ limit: 1, windowMs: 1000, maxKeys: 2 });
    limiter.take("a", 0);
    limiter.take("b", 0);
    expect(limiter.take("c", 0)).toBe(true);
    // "a" was evicted to make room, so its count starts over; "b" was not.
    expect(limiter.take("b", 0)).toBe(false);
    expect(limiter.take("a", 0)).toBe(true);
  });

  it("keeps a refused key ahead of newer keys when it needs room", () => {
    const limiter = createAttemptLimiter({ limit: 1, windowMs: 1000, maxKeys: 2 });
    limiter.take("a", 0);
    limiter.take("b", 0);
    expect(limiter.take("a", 0)).toBe(false);
    expect(limiter.take("c", 0)).toBe(true);
    // "b" was used least recently, so it went instead of the refused "a".
    expect(limiter.take("a", 0)).toBe(false);
    expect(limiter.take("b", 0)).toBe(true);
  });
});

describe("clientAddress", () => {
  const req = (headers: Record<string, string>) => new Request("http://x", { headers });

  it("takes the first x-forwarded-for entry", () => {
    expect(clientAddress(req({ "x-forwarded-for": "1.1.1.1, 2.2.2.2", "x-real-ip": "3.3.3.3" }))).toBe("1.1.1.1");
  });

  it("falls back to x-real-ip, then unknown", () => {
    expect(clientAddress(req({ "x-real-ip": "3.3.3.3" }))).toBe("3.3.3.3");
    expect(clientAddress(req({}))).toBe("unknown");
  });
});
