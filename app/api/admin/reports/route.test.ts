import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AdminReports } from "@/lib/reports/adminReports";

const supabase = { name: "the caller's own client" };
let gate: { ok: true; supabase: unknown; orgId: string } | { ok: false; status: 401 | 403 };
let loaded: AdminReports | null;
const loadAdminReports = vi.fn<(...args: unknown[]) => Promise<AdminReports | null>>(async () => loaded);

vi.mock("@/lib/members/access", () => ({ requireOrgAdmin: async () => gate }));
vi.mock("@/lib/reports/adminReports", () => ({ loadAdminReports: (...args: unknown[]) => loadAdminReports(...args) }));

const { GET } = await import("./route");

const ana = { first_name: "Ana", last_name: "Okafor", preferred_name: null, suffix: null };
const STORED = "https://p.supabase.co/storage/v1/object/public/avatars/o1/profiles/p1/avatar.jpg";

beforeEach(() => {
  loadAdminReports.mockClear();
  gate = { ok: true, supabase, orgId: "o1" };
  loaded = {
    reports: [
      {
        id: "r1",
        reported_text: "Reported words",
        photo_count: 1,
        note: "Not kind",
        created_at: "2026-12-17T15:00:00Z",
        message_deleted: false,
        reporter: ana,
        sender: null,
        earlier: [{ position: 1, body: "First words", has_photo: false, sender: ana }],
      },
    ],
    removed: [],
    content: [
      {
        id: "c1",
        kind: "profile",
        author: ana,
        anonymous: false,
        group_name: null,
        parent_title: null,
        text: "Ana Okafor",
        note: null,
        created_at: "2026-12-17T15:00:00Z",
        reporter: null,
        photo_url: STORED,
        has_photo: true,
      },
    ],
    deletedContent: [],
    photos: { r1: ["https://signed/0"] },
    contentPhotos: { c1: "https://signed/c1" },
  };
});

describe("GET /api/admin/reports", () => {
  it("answers what the page shows, read as the church admin for their own church", async () => {
    const response = await GET();
    expect(response.status).toBe(200);
    expect(loadAdminReports).toHaveBeenCalledWith(supabase, "o1");
    const body = await response.json();
    expect(body.reports).toEqual(loaded!.reports);
    expect(body.photos).toEqual(loaded!.photos);
    expect(body.contentPhotos).toEqual(loaded!.contentPhotos);
    expect(body).toMatchObject({ removed: [], deletedContent: [], content: [{ id: "c1", text: "Ana Okafor", has_photo: true }] });
  });

  it("leaves out a photo's stored address", async () => {
    expect(await (await GET()).text()).not.toContain(STORED);
  });

  it.each([401, 403] as const)("passes the gate's %i through and reads nothing", async (status) => {
    gate = { ok: false, status };
    const response = await GET();
    expect(response.status).toBe(status);
    expect(Object.keys(await response.json())).toEqual(["error"]);
    expect(loadAdminReports).not.toHaveBeenCalled();
  });

  it("answers 500, never an empty list, when a list couldn't be read", async () => {
    loaded = null;
    const response = await GET();
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "Couldn't load reports." });
  });

  it("is never kept by a cache, whatever it answers", async () => {
    const answers = [await GET()];
    loaded = null;
    answers.push(await GET());
    gate = { ok: false, status: 403 };
    answers.push(await GET());
    for (const answer of answers) expect(answer.headers.get("Cache-Control")).toBe("private, no-store");
  });
});
