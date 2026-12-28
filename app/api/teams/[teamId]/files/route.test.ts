import { beforeEach, describe, expect, it, vi } from "vitest";

const ORG = "a0000000-0000-4000-8000-000000000001";
const TEAM = "b0000000-0000-4000-8000-000000000002";
const ITEM = "c0000000-0000-4000-8000-000000000003";
const KEY = `${ORG}/teams/${TEAM}/${ITEM}.pdf`;
const PDF = "%PDF-1.4\nstartxref\n9\n%%EOF";

type Answer = { data?: unknown; error: { code: string } | null };
let user: { id: string } | null;
let org: Answer;
let canEdit: Answer;
let stored: { data: Blob | null; error: { message: string } | null };
let listed: Answer;
const requestRpc = vi.fn(async (fn: string, args?: unknown) => {
  void args;
  return fn === "app_request_org_id" ? org : canEdit;
});
const serviceRpc = vi.fn(async (fn: string, args: unknown) => {
  void fn;
  void args;
  return listed;
});
const download = vi.fn(async (key: string) => {
  void key;
  return stored;
});
const removeTeamFile = vi.hoisted(() => vi.fn(async () => [] as string[]));
vi.mock("@/lib/storage/delete", () => ({ removeTeamFile }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user } }) }, rpc: requestRpc }),
  createServiceClient: async () => ({ storage: { from: () => ({ download }) }, rpc: serviceRpc }),
}));
const logged = vi.spyOn(console, "log").mockImplementation(() => {});

const { POST } = await import("./route");

beforeEach(() => {
  vi.clearAllMocks();
  user = { id: "u1" };
  org = { data: ORG, error: null };
  canEdit = { data: true, error: null };
  stored = { data: new Blob([PDF]), error: null };
  listed = { error: null };
});

const post = (body: unknown = { id: ITEM, title: "Slides" }, teamId = TEAM) =>
  POST(new Request("https://two42.test", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }), {
    params: Promise.resolve({ teamId }),
  });

describe("POST /api/teams/[teamId]/files", () => {
  it("lists a stored PDF for its own church and team", async () => {
    const response = await post();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(requestRpc).toHaveBeenCalledWith("can_edit_team_page", { _team_id: TEAM });
    expect(download).toHaveBeenCalledExactlyOnceWith(KEY);
    expect(serviceRpc).toHaveBeenCalledExactlyOnceWith("team_pdf_add", { _org_id: ORG, _team_id: TEAM, _item_id: ITEM, _title: "Slides" });
    expect(removeTeamFile).not.toHaveBeenCalled();
  });

  it.each([
    ["someone signed out", () => (user = null), 401],
    ["someone who can't change the page", () => (canEdit = { data: false, error: null }), 403],
    ["everyone when the right can't be checked", () => (canEdit = { data: null, error: { code: "57014" } }), 500],
    ["someone with no church", () => (org = { data: null, error: null }), 503],
  ])("refuses %s before it reads the file", async (_who, arrange, status) => {
    arrange();
    expect((await post()).status).toBe(status);
    expect(download).not.toHaveBeenCalled();
    expect(serviceRpc).not.toHaveBeenCalled();
  });

  it.each([
    ["no body", "not json"],
    ["no title", { id: ITEM, title: " " }],
    ["a title of 81 characters", { id: ITEM, title: "a".repeat(81) }],
    ["an id that is a path", { id: `../${ITEM}`, title: "Slides" }],
  ])("refuses %s", async (_what, body) => {
    expect((await post(body)).status).toBe(400);
    expect(download).not.toHaveBeenCalled();
  });

  it("refuses a team id that is not one", async () => {
    expect((await post(undefined, "clean-up")).status).toBe(400);
  });

  it("refuses a file that is not a PDF, whatever it is called, and removes it", async () => {
    stored = { data: new Blob(["<html>"], { type: "application/pdf" }), error: null };
    expect((await post({ id: ITEM, title: "Slides.pdf" })).status).toBe(422);
    expect(removeTeamFile).toHaveBeenCalledExactlyOnceWith(ORG, KEY);
    expect(serviceRpc).not.toHaveBeenCalled();
  });

  it("removes the file of an 11th item", async () => {
    listed = { error: { code: "TP002" } };
    expect((await post()).status).toBe(409);
    expect(removeTeamFile).toHaveBeenCalledExactlyOnceWith(ORG, KEY);
  });

  it("keeps the file for another try when it could not be read or listed, and logs no title or key", async () => {
    stored = { data: null, error: { message: "down" } };
    expect((await post()).status).toBe(500);
    stored = { data: new Blob([PDF]), error: null };
    listed = { error: { code: "57014" } };
    expect((await post()).status).toBe(500);
    listed = { error: { code: "TP001" } };
    expect((await post()).status).toBe(404);
    expect(removeTeamFile).not.toHaveBeenCalled();
    const lines = JSON.stringify(logged.mock.calls);
    expect(lines).not.toContain("Slides");
    expect(lines).not.toContain(".pdf");
  });
});
