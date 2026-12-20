import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { encryptBody } from "@/lib/prayer/crypto";
import { testKeys } from "@/lib/prayer/testKeys";
import type { Database } from "@/lib/supabase/database.types";
import { listDeletedContentReports, listOpenContentReports } from "./contentReports";

const ORG = "11111111-1111-4111-8111-111111111111";
const keys = testKeys();
const ana = { first_name: "Ana", last_name: "Okafor", preferred_name: null, suffix: null };

let rows: Record<string, unknown>[];
let readError: { message: string } | null;
const calls: [string, ...unknown[]][] = [];

function client() {
  const chain: Record<string, (...args: unknown[]) => unknown> = {};
  for (const method of ["select", "eq", "is", "gte", "order"]) {
    chain[method] = (...args: unknown[]) => {
      calls.push([method, ...args]);
      return chain;
    };
  }
  chain.range = (from: unknown, to: unknown) => {
    calls.push(["range", from, to]);
    return Promise.resolve(readError ? { data: null, error: readError } : { data: rows.slice(from as number, (to as number) + 1), error: null });
  };
  return { from: (table: string) => (calls.push(["from", table]), chain) } as unknown as SupabaseClient<Database>;
}

function row(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    org_id: ORG,
    kind: "announcement_comment",
    target_id: `t-${id}`,
    parent_title: "Picnic",
    copy_body: "Rude words",
    copy_ciphertext: null,
    copy_avatar_url: null,
    copy_is_anonymous: false,
    note: null,
    created_at: "2026-12-17T15:00:00Z",
    resolved_at: "2026-12-18T15:00:00Z",
    reporter: ana,
    author: ana,
    resolver: ana,
    has_reported_photo: null,
    group: { name: "Tuesday Group" },
    ...overrides,
  };
}

beforeEach(() => {
  rows = [];
  readError = null;
  calls.length = 0;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("listOpenContentReports", () => {
  it("reads the church's open reports only, newest first", async () => {
    await listOpenContentReports(client(), ORG, keys);
    expect(calls).toContainEqual(["from", "content_reports"]);
    expect(calls).toContainEqual(["eq", "org_id", ORG]);
    expect(calls).toContainEqual(["is", "resolved_at", null]);
    const select = calls.find(([method]) => method === "select")?.[1] as string;
    expect(select).not.toMatch(/email|\*/);
  });

  it("opens a sealed prayer copy with the reported row's own id", async () => {
    rows = [
      row("r1", {
        kind: "prayer_comment",
        target_id: "c1",
        copy_body: null,
        copy_ciphertext: encryptBody(keys, ORG, "c1", "Sealed words"),
      }),
    ];
    const [report] = (await listOpenContentReports(client(), ORG, keys))!;
    expect(report.text).toBe("Sealed words");
    expect(report.group_name).toBe("Tuesday Group");
  });

  it("reads a copy it can't open as unavailable, without failing the list", async () => {
    rows = [row("r1", { kind: "prayer_request", copy_body: null, copy_ciphertext: "v1:garbage" })];
    expect((await listOpenContentReports(client(), ORG, keys))![0].text).toBeNull();
    expect((await listOpenContentReports(client(), ORG, null))![0].text).toBeNull();
  });

  it("keeps an unconverted plaintext prayer copy", async () => {
    rows = [row("r1", { kind: "prayer_request", copy_body: "Plain words" })];
    expect((await listOpenContentReports(client(), ORG, keys))![0].text).toBe("Plain words");
  });

  it("never names the writer of an anonymous post", async () => {
    rows = [row("r1", { kind: "prayer_request", copy_is_anonymous: true })];
    const [report] = (await listOpenContentReports(client(), ORG, keys))!;
    expect(report.anonymous).toBe(true);
    expect(report.author).toBeNull();
  });

  it("says whether a reported profile still has the reported photo to delete", async () => {
    rows = [
      row("r1", { kind: "profile", copy_avatar_url: "https://x/a.jpg", has_reported_photo: true }),
      row("r2", { kind: "profile", copy_avatar_url: "https://x/b.jpg", has_reported_photo: false }),
      row("r3", { kind: "profile", copy_avatar_url: "https://x/c.jpg", has_reported_photo: null }),
    ];
    const reports = (await listOpenContentReports(client(), ORG, keys))!;
    expect(calls.find(([method]) => method === "select")?.[1]).toContain("has_reported_photo");
    expect(reports.map((r) => [r.photo_url, r.has_photo])).toEqual([
      ["https://x/a.jpg", true],
      ["https://x/b.jpg", false],
      ["https://x/c.jpg", false],
    ]);
  });

  it("returns null when the read fails", async () => {
    readError = { message: "boom" };
    expect(await listOpenContentReports(client(), ORG, keys)).toBeNull();
  });

  it("reads every page of a queue longer than the row cap, in a stable order", async () => {
    rows = Array.from({ length: 1001 }, (_, i) => row(`r${i}`));
    expect((await listOpenContentReports(client(), ORG, keys))!).toHaveLength(1001);
    expect(calls).toContainEqual(["order", "id"]);
    expect(calls.filter(([method]) => method === "range")).toHaveLength(3);
  });
});

describe("listDeletedContentReports", () => {
  it("lists each deleted post once, from the church's last 30 days", async () => {
    rows = [row("r1"), row("r2", { target_id: "t-r1" }), row("r3")];
    const deleted = (await listDeletedContentReports(client(), ORG, keys, new Date("2026-12-20T00:00:00Z")))!;
    expect(deleted.map((r) => r.id)).toEqual(["r1", "r3"]);
    expect(calls).toContainEqual(["eq", "org_id", ORG]);
    expect(calls).toContainEqual(["eq", "resolution", "deleted"]);
    expect(calls).toContainEqual(["gte", "resolved_at", "2026-11-20T00:00:00.000Z"]);
  });

  it("reads on past a page of repeats until it has distinct targets", async () => {
    rows = [...Array.from({ length: 1000 }, (_, i) => row(`r${i}`, { target_id: "t-same" })), row("older")];
    const deleted = (await listDeletedContentReports(client(), ORG, keys, new Date("2026-12-20T00:00:00Z")))!;
    expect(deleted.map((r) => r.id)).toEqual(["r0", "older"]);
  });

  it("stops reading at 200 distinct targets", async () => {
    rows = Array.from({ length: 1500 }, (_, i) => row(`r${i}`));
    const deleted = (await listDeletedContentReports(client(), ORG, keys, new Date("2026-12-20T00:00:00Z")))!;
    expect(deleted).toHaveLength(200);
    expect(calls.filter(([method]) => method === "range")).toHaveLength(1);
  });

  it("returns null when a page fails", async () => {
    readError = { message: "boom" };
    expect(await listDeletedContentReports(client(), ORG, keys)).toBeNull();
  });
});
