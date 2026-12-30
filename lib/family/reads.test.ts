import { beforeEach, describe, expect, it, vi } from "vitest";

const answers: Record<string, { data: unknown; error: { code: string } | null }> = {};
const rpc = vi.fn<(name: string, args?: unknown) => unknown>((name) => {
  const answer = answers[name] ?? { data: null, error: null };
  const page = {
    order: () => page,
    range: async (from: number, to: number) => ({
      ...answer,
      data: Array.isArray(answer.data) ? answer.data.slice(from, to + 1) : null,
    }),
  };
  return Object.assign(Promise.resolve(answer), page);
});
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ rpc }) }));
vi.mock("@/lib/storage/upload", () => ({
  mintSignedUrls: async (urls: (string | null)[]) => urls.map((url) => url && `signed:${url}`),
}));

const reads = await import("./reads");

beforeEach(() => {
  rpc.mockClear();
  for (const name of Object.keys(answers)) delete answers[name];
});

describe("family reads", () => {
  it("signs each photo, and leaves a person without one alone", async () => {
    answers.my_family = { data: [{ id: "r1", avatar_url: "org/a.jpg" }, { id: "r2", avatar_url: null }], error: null };
    expect(await reads.readMyFamily()).toEqual({
      data: [{ id: "r1", avatar_url: "signed:org/a.jpg" }, { id: "r2", avatar_url: null }],
      error: null,
    });
  });

  it("hands a failed read back rather than an empty family", async () => {
    answers.my_family = { data: null, error: { code: "XX000" } };
    answers.visible_family_links = { data: null, error: { code: "XX000" } };
    expect(await reads.readMyFamily()).toEqual({ data: null, error: { code: "XX000" } });
    expect(await reads.readVisibleFamilyLinks()).toEqual({ data: null, error: { code: "XX000" } });
  });

  it("reads the links on entries", async () => {
    answers.visible_family_links = { data: [{ parent_id: "p1", child_id: "p2" }], error: null };
    expect(await reads.readVisibleFamilyLinks()).toEqual({ data: [{ parent_id: "p1", child_id: "p2" }], error: null });
  });

  it("asks as the signed-in person, naming only the other one and which way it goes", async () => {
    expect(await reads.askFamily("p1", "parent")).toEqual({ ok: true });
    expect(rpc).toHaveBeenCalledWith("family_link_ask", { _person_id: "p1", _asked_is: "parent" });
    await reads.askFamilyInSetup("p1", "child", "Rowe");
    expect(rpc).toHaveBeenCalledWith("family_link_ask_in_setup", {
      _person_id: "p1",
      _asked_is: "child",
      _last_name: "Rowe",
    });
  });

  it("passes on why the server refused", async () => {
    answers.family_link_ask = { data: null, error: { code: "FL002" } };
    expect(await reads.askFamily("p1", "parent")).toEqual({ ok: false, error: { code: "FL002" } });
  });

  it("tells an answered request from one that is gone", async () => {
    answers.family_link_accept = { data: true, error: null };
    answers.family_link_decline = { data: false, error: null };
    expect(await reads.acceptFamily("r1")).toEqual({ ok: true });
    expect(await reads.declineFamily("r1")).toEqual({ ok: false, gone: true });
  });
});
