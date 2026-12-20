import type { SupabaseClient } from "@supabase/supabase-js";

import { createSupabaseBackend } from "./supabaseBackend";

jest.mock("@/log", () => ({ logError: jest.fn(), logWarn: jest.fn(), logInfo: jest.fn() }));

const viewer = { userId: "p1", orgId: "o1" } as Parameters<ReturnType<typeof createSupabaseBackend>["saveProfile"]>[0];

function clientAnswering(result: { data: unknown; error: unknown }) {
  const chain = { update: () => chain, eq: () => chain, select: async () => result };
  return { from: () => chain } as unknown as SupabaseClient;
}

describe("saveProfile", () => {
  it("puts a refused website beside its field in plain words", async () => {
    const client = clientAnswering({
      data: null,
      error: { code: "23514", message: 'new row for relation "profiles" violates check constraint "profiles_website_url_check"' },
    });
    await expect(createSupabaseBackend(client).saveProfile(viewer, { website_url: "http://x.test" })).resolves.toEqual({
      ok: false,
      message: "Use an address that starts with https://.",
      fields: { website_url: "Use an address that starts with https://." },
    });
  });

  it("gives the general message for any other refusal", async () => {
    const client = clientAnswering({ data: null, error: { code: "42501", message: "permission denied" } });
    const saved = await createSupabaseBackend(client).saveProfile(viewer, { first_name: "Hank" });
    expect(saved.ok).toBe(false);
    expect("fields" in saved).toBe(false);
  });
});
