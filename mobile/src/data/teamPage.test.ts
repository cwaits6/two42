import { ok, recordingClient, refused, respond, type Answer } from "./testing/recordingClient";
import { createSupabaseTeamPage } from "./teamPage";
import type { Viewer } from "./types";

jest.mock("@/config", () => ({ webUrl: (path: string) => `https://web.test${path}` }));
const mockLogs: unknown[][] = [];
jest.mock("@/log", () => ({
  logError: (...args: unknown[]) => (mockLogs.push(args), "ref-1"),
  logWarn: (...args: unknown[]) => (mockLogs.push(args), "ref-2"),
}));

const ORG = "aaaaaaaa-0000-4000-8000-000000000001";
const TEAM = "bbbbbbbb-0000-4000-8000-000000000001";
const ITEM = "cccccccc-0000-4000-8000-000000000001";
const KEY = `${ORG}/teams/${TEAM}/${ITEM}.pdf`;
const viewer = { userId: "u1", orgId: ORG } as Viewer;
const link = { id: "i1", kind: "link" as const, title: "Slides", url: "https://slides.test" };
const pdf = { id: ITEM, title: "Guide", pdf: new ArrayBuffer(4) };
const FULL = "A team can have up to 10 files and links. Delete one to add another.";

function setup({ tables = {}, rpc = {}, uploadError = null }: { tables?: Record<string, Answer>; rpc?: Record<string, Answer>; uploadError?: unknown } = {}) {
  const { client, queries, rpcs } = recordingClient(tables, { rpc: { app_request_org_id: ok(ORG), ...rpc } });
  const upload = jest.fn(async (..._args: unknown[]) => ({ error: uploadError }));
  const createSignedUrl = jest.fn(async (..._args: unknown[]): Promise<Answer> => ok({ signedUrl: "https://signed.test" }));
  const from = jest.fn((_bucket: string) => ({ upload, createSignedUrl }));
  Object.assign(client, { storage: { from } });
  return { page: createSupabaseTeamPage(client), queries, rpcs, upload, createSignedUrl, from };
}

let web: ReturnType<typeof respond>;
beforeEach(() => {
  mockLogs.length = 0;
  web = respond(200, { ok: true });
});
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("reading a team's page", () => {
  it("reads About and the items of the viewer's church, in order", async () => {
    const { page, queries } = setup({ tables: { team_pages: ok({ about: "Hello" }), team_page_items: ok([link]) } });
    expect(await page.teamReading(viewer, TEAM)).toEqual({ about: { text: "Hello" }, items: [link] });
    for (const calls of [queries.team_pages[0], queries.team_page_items[0]]) {
      expect(calls).toContainEqual(["eq", "org_id", ORG]);
      expect(calls).toContainEqual(["eq", "team_id", TEAM]);
    }
    expect(queries.team_page_items[0]).toContainEqual(["order", "position"]);
  });

  it("tells a team with nothing from a part that couldn't be read", async () => {
    const empty = setup({ tables: { team_pages: ok(null), team_page_items: ok([]) } });
    expect(await empty.page.teamReading(viewer, TEAM)).toEqual({ about: { text: null }, items: [] });
    const noAbout = setup({ tables: { team_pages: refused, team_page_items: ok([link]) } });
    expect(await noAbout.page.teamReading(viewer, TEAM)).toEqual({ about: null, items: [link] });
    const noItems = setup({ tables: { team_pages: ok({ about: "Hello" }), team_page_items: refused } });
    expect(await noItems.page.teamReading(viewer, TEAM)).toEqual({ about: { text: "Hello" }, items: null });
  });
});

describe("changing a team's page", () => {
  it("asks the server for each change", async () => {
    const { page, rpcs } = setup();
    await page.teamSaveAbout(TEAM, "");
    await page.teamAddLink(TEAM, { title: "Slides", url: "https://slides.test" });
    await page.teamRenameItem("i1", "Notes");
    await page.teamReorderItems(TEAM, ["i2", "i1"]);
    expect(await page.teamDeleteItem(link)).toEqual({ ok: true });
    expect(rpcs).toEqual([
      ["team_about_save", { _team_id: TEAM, _about: "" }],
      ["team_link_add", { _team_id: TEAM, _title: "Slides", _url: "https://slides.test" }],
      ["team_item_rename", { _item_id: "i1", _title: "Notes" }],
      ["team_items_reorder", { _team_id: TEAM, _ids: ["i2", "i1"] }],
      ["team_item_delete", { _item_id: "i1" }],
    ]);
    await settle();
    expect(web).not.toHaveBeenCalled();
  });

  it("says what each refusal means, and logs no title, link or text", async () => {
    const no: Answer = { data: null, error: { code: "TP001" } };
    const { page } = setup({
      rpc: { team_about_save: no, team_link_add: { data: null, error: { code: "TP002" } }, team_item_rename: no, team_items_reorder: no, team_item_delete: no },
    });
    expect(await page.teamSaveAbout(TEAM, "Private words")).toEqual({ ok: false, message: "Couldn't save About. Try again." });
    expect(await page.teamAddLink(TEAM, { title: "Private title", url: "https://private.test" })).toEqual({ ok: false, message: FULL });
    expect(await page.teamRenameItem("i1", "Private title")).toEqual({ ok: false, message: "Couldn't save the title. Try again." });
    expect(await page.teamReorderItems(TEAM, ["i1"])).toEqual({ ok: false, message: "Couldn't reorder the files and links. Try again." });
    expect(await page.teamDeleteItem({ ...link, title: "Private title" })).toEqual({ ok: false, message: "Couldn't delete Private title. Try again." });
    expect(JSON.stringify(mockLogs)).not.toMatch(/private/i);
  });

  it("has the web app remove a deleted PDF's file", async () => {
    const { page } = setup();
    expect(await page.teamDeleteItem({ id: ITEM, kind: "pdf", title: "Guide", url: null })).toEqual({ ok: true });
    await settle();
    expect(web.mock.calls[0][0]).toBe("https://web.test/api/teams/files/clean-up");
  });
});

describe("adding a PDF", () => {
  it("uploads it under the church and the team, then has the web app list it", async () => {
    const { page, upload, from } = setup();
    expect(await page.teamAddPdf(TEAM, pdf)).toEqual({ ok: true });
    expect(from).toHaveBeenCalledWith("team-files");
    expect(upload).toHaveBeenCalledWith(KEY, pdf.pdf, { contentType: "application/pdf", upsert: false, cacheControl: "0" });
    expect(web.mock.calls[0][0]).toBe(`https://web.test/api/teams/${TEAM}/files`);
    expect(JSON.parse(String(web.mock.calls[0][1]?.body))).toEqual({ id: ITEM, title: "Guide" });
  });

  it.each([
    ["the team is full", 409, { ok: false, message: FULL }],
    ["nothing was stored", 500, { ok: false, message: "Couldn't add the PDF. Try again." }],
    ["the file was stored before", 200, { ok: true }],
  ])("has the web app say why an upload was refused: %s", async (_why, status, result) => {
    web = respond(status, { ok: status === 200 });
    expect(await setup({ uploadError: { message: "refused" } }).page.teamAddPdf(TEAM, pdf)).toEqual(result);
    expect(web).toHaveBeenCalledTimes(1);
  });

  it.each([
    [409, FULL],
    [422, "Choose a PDF."],
    [500, "Couldn't add the PDF. Try again."],
  ])("says what an answer of %d means", async (status, message) => {
    respond(status, {});
    expect(await setup().page.teamAddPdf(TEAM, pdf)).toEqual({ ok: false, message });
  });

  it("is not added when the answer is another page", async () => {
    respond(200, "<!doctype html>", "text/html");
    expect(await setup().page.teamAddPdf(TEAM, pdf)).toMatchObject({ ok: false });
  });
});

describe("opening a PDF", () => {
  it("signs its address for one minute, and gives none when it can't", async () => {
    const { page, createSignedUrl } = setup();
    expect(await page.teamPdfAddress(TEAM, ITEM)).toBe("https://signed.test");
    expect(createSignedUrl).toHaveBeenCalledWith(KEY, 60);
    createSignedUrl.mockResolvedValue({ data: null, error: { message: "not found" } });
    expect(await page.teamPdfAddress(TEAM, ITEM)).toBeNull();
    expect(await setup({ rpc: { app_request_org_id: ok(null) } }).page.teamPdfAddress(TEAM, ITEM)).toBeNull();
  });
});
