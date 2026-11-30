// The feedback route's per-person hourly limit: a count before the insert
// stops a steady stream, and a count after it (which includes the new row)
// keeps simultaneous submissions from all getting through. A failed first
// count refuses the submission; a failed second one emails nobody. The fakes
// yield between steps so two requests interleave the way they would against
// a real database.

import { beforeEach, describe, expect, it, vi } from "vitest";

const afterTasks: Promise<unknown>[] = [];
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: (task: () => Promise<unknown>) => {
    afterTasks.push(task());
  },
}));

const USER = "user-1";
const ORG = "org-1";
let rows: { profile_id: string; created_at: string }[];
let countErrors: (null | { message: string })[];

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: USER, email: "ana@example.com" } } }) },
    from: (table: string) => {
      if (table === "profiles") {
        const chain = {
          select: () => chain,
          eq: () => chain,
          single: async () => ({
            data: { org_id: ORG, role: "member", first_name: "Ana", last_name: "Okafor", preferred_name: null, suffix: null },
            error: null,
          }),
        };
        return chain;
      }
      return {
        insert: async (row: { profile_id: string }) => {
          await tick();
          rows.push({ profile_id: row.profile_id, created_at: new Date().toISOString() });
          return { error: null };
        },
      };
    },
  }),
  createServiceClient: async () => ({
    from: (table: string) => {
      if (table === "profiles") {
        const chain = {
          select: () => chain,
          eq: () => chain,
          not: async () => ({ data: [{ email: "admin@example.com" }], error: null }),
        };
        return chain;
      }
      const chain = {
        select: () => chain,
        eq: () => chain,
        gte: async () => {
          await tick();
          const error = countErrors.shift() ?? null;
          return error ? { count: null, error } : { count: rows.length, error: null };
        },
      };
      return chain;
    },
  }),
}));

const sendFeedbackEmail = vi.fn();
vi.mock("@/lib/email/resend", () => ({
  sendFeedbackEmail: (...args: unknown[]) => sendFeedbackEmail(...args),
}));
vi.mock("@/lib/email/identity", () => ({ resolveEmailBranding: async () => ({}) }));
vi.mock("@/lib/email/quota", () => ({ reserveEmailQuota: async () => true }));

const { POST } = await import("@/app/api/feedback/route");

function submit() {
  return POST(
    new Request("http://localhost/api/feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "idea", message: "Add a prayer list" }),
    }),
  );
}

function seedRows(n: number) {
  rows = Array.from({ length: n }, () => ({ profile_id: USER, created_at: new Date().toISOString() }));
}

beforeEach(() => {
  seedRows(0);
  countErrors = [];
  afterTasks.length = 0;
  sendFeedbackEmail.mockReset().mockResolvedValue(undefined);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("POST /api/feedback", () => {
  it("lets at most one of two simultaneous submissions through when one slot remains", async () => {
    seedRows(4);

    const results = await Promise.all([submit(), submit()]);
    await Promise.all(afterTasks);

    const statuses = results.map((r) => r.status);
    expect(statuses.filter((s) => s === 200).length).toBeLessThanOrEqual(1);
    expect(statuses.every((s) => s === 200 || s === 429)).toBe(true);
    expect(sendFeedbackEmail.mock.calls.length).toBeLessThanOrEqual(1);
  });

  it("accepts the last slot, then refuses the next submission before storing it", async () => {
    seedRows(4);

    expect((await submit()).status).toBe(200);
    expect((await submit()).status).toBe(429);
    expect(rows).toHaveLength(5);
  });

  it("refuses and stores nothing when the first count fails", async () => {
    countErrors = [{ message: "connection reset" }];

    const res = await submit();

    expect(res.status).toBe(500);
    expect(rows).toHaveLength(0);
    expect(afterTasks).toHaveLength(0);
  });

  it("reports the stored row as saved but emails nobody when the count after the insert fails", async () => {
    countErrors = [null, { message: "connection reset" }];

    const res = await submit();

    expect(res.status).toBe(200);
    expect(rows).toHaveLength(1);
    expect(afterTasks).toHaveLength(0);
    expect(sendFeedbackEmail).not.toHaveBeenCalled();
  });
});
