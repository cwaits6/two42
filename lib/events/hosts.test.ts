import { beforeEach, describe, expect, it, vi } from "vitest";
import type { HiddenPerson } from "@/lib/people/hiddenPeople";
import { hiddenPerson } from "@/lib/people/testPeople";

type Answer = { data: unknown; error: { code: string } | null };
let rpc: Record<string, Answer>;
let row: Answer;
const asked: string[] = [];
const filters: [string, string][] = [];

let hidden: HiddenPerson[] | null = [];
vi.mock("@/lib/people/readHiddenPeople", () => ({ readHiddenPeople: async () => hidden }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    const chain = {
      select: () => chain,
      eq: (column: string, value: string) => {
        filters.push([column, value]);
        return chain;
      },
      order: () => chain,
      maybeSingle: async () => row,
    };
    return {
      from: () => chain,
      rpc: async (name: string) => {
        asked.push(name);
        return rpc[name];
      },
    };
  },
}));
vi.mock("@/lib/storage/read", () => ({
  mintSignedUrls: async (urls: (string | null | undefined)[]) => urls.map((u) => (u ? `signed:${u}` : null)),
}));

const { getEventAccess, getEventHosts } = await import("./hosts");

const yes: Answer = { data: true, error: null };
const no: Answer = { data: false, error: null };
const failed: Answer = { data: null, error: { code: "57014" } };

beforeEach(() => {
  hidden = [];
  asked.length = 0;
  filters.length = 0;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("getEventAccess", () => {
  it("asks nothing for someone with Manage calendar", async () => {
    expect(await getEventAccess({ permissions: ["calendar"] }, "e1")).toEqual({ canManage: true, canDelete: true });
    expect(asked).toEqual([]);
  });

  it("tells a co-host from the person who made the event", async () => {
    rpc = { can_manage_event: yes, can_delete_event: no };
    expect(await getEventAccess({ permissions: [] }, "e1")).toEqual({ canManage: true, canDelete: false });
    rpc = { can_manage_event: yes, can_delete_event: yes };
    expect(await getEventAccess({ permissions: [] }, "e1")).toEqual({ canManage: true, canDelete: true });
  });

  it("reports a failed check as failed, never as allowed", async () => {
    rpc = { can_manage_event: yes, can_delete_event: failed };
    expect(await getEventAccess({ permissions: [] }, "e1")).toBe("failed");
  });
});

describe("getEventHosts", () => {
  const ruth = { id: "u2", first_name: "Ruth", last_name: null, preferred_name: null, suffix: null, avatar_url: "a.jpg" };

  it("reads the series' hosts for one of its dates and signs their photos", async () => {
    row = {
      data: { created_by: "u1", show_maker_as_host: false, maker: null, event_hosts: [{ profile_id: "u2", person: ruth }] },
      error: null,
    };
    expect(await getEventHosts({ id: "g1" }, { id: "date", series_id: "series" })).toEqual({
      maker: { id: "u1", person: null },
      makerShown: false,
      coHosts: [{ id: "u2", person: { ...ruth, avatar_url: "signed:a.jpg" } }],
    });
    expect(filters).toEqual([["id", "series"], ["group_id", "g1"]]);
  });

  it("has no maker when none is on record", async () => {
    row = { data: { created_by: null, show_maker_as_host: true, maker: null, event_hosts: [] }, error: null };
    expect(await getEventHosts({ id: "g1" }, { id: "e1", series_id: null })).toEqual({ maker: null, makerShown: true, coHosts: [] });
  });

  it("is null when the read fails", async () => {
    row = failed;
    expect(await getEventHosts({ id: "g1" }, { id: "e1", series_id: null })).toBeNull();
  });

  it("names a hidden maker and co-host, and is null when hidden people couldn't be read", async () => {
    row = {
      data: { created_by: "u1", maker: null, event_hosts: [{ profile_id: "u2", person: null }] },
      error: null,
    };
    hidden = [hiddenPerson("u1", { avatar_url: "m.jpg" }), hiddenPerson("u2", { avatar_url: "h.jpg" })];
    const hosts = await getEventHosts({ id: "g1" }, { id: "e1", series_id: null });
    expect(hosts?.maker).toEqual({
      id: "u1",
      person: expect.objectContaining({ first_name: "Hana", avatar_url: "signed:m.jpg" }),
    });
    expect(hosts?.coHosts).toEqual([
      { id: "u2", person: expect.objectContaining({ first_name: "Hana", avatar_url: "signed:h.jpg" }) },
    ]);
    hidden = null;
    expect(await getEventHosts({ id: "g1" }, { id: "e1", series_id: null })).toBeNull();
  });
});
