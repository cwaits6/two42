import type { SupabaseClient } from "@supabase/supabase-js";

import { logError } from "@/log";

import { ReadError } from "../backend";
import type { Viewer } from "../types";
import type { MessageReport } from "./reportRequest";
import { createSupabaseSafety, REPORT_PHOTO_BUCKET, reportPhotoKey } from "./safety";

const viewer = { userId: "me", orgId: "org1" } as Viewer;
const REPORT_ID = "11111111-1111-4111-8111-111111111111";

type Upload = { error: { message: string; statusCode?: string } | null };

function setUp({ token = "t1", uploads = [] as Upload[] } = {}) {
  const upload = jest.fn(async (_key: string, _body: ArrayBuffer, _options: object): Promise<Upload> => uploads.shift() ?? { error: null });
  const from = jest.fn((_bucket: string) => ({ upload }));
  const client = {
    auth: { getSession: async () => ({ data: { session: token ? { access_token: token } : null }, error: null }) },
    storage: { from },
  } as unknown as SupabaseClient;
  const readFile = jest.fn(async (_uri: string) => new Uint8Array([1, 2, 3]));
  return { safety: createSupabaseSafety(client, readFile), upload, from, readFile };
}

function respond(...answers: { status: number; body: unknown }[]) {
  const fetchMock = jest.fn(async (_url: string, _init?: RequestInit) => {
    const next = answers.length > 1 ? answers.shift()! : answers[0];
    return new Response(typeof next.body === "string" ? next.body : JSON.stringify(next.body), { status: next.status });
  });
  global.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

const report: MessageReport = {
  messageId: "22222222-2222-4222-8222-222222222222",
  text: "Hello",
  note: null,
  earlier: [{ messageId: "33333333-3333-4333-8333-333333333333", text: "Before", hasPhoto: false }],
  photoCount: 2,
};

beforeEach(() => jest.mocked(logError).mockClear());

describe("reportMessage", () => {
  it("posts the report to the web route, then uploads each photo as <org>/reports/<id>/<n>.jpg", async () => {
    const fetchMock = respond({ status: 200, body: { id: REPORT_ID } });
    const { safety, upload, from, readFile } = setUp();
    const photos = [jest.fn(async () => "file:///a.jpg"), jest.fn(async () => "file:///b.jpg")];
    await expect(safety.reportMessage(viewer, report, photos)).resolves.toEqual({ ok: true, photosNotSent: 0 });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/api\/messages\/reports$/);
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual(report);
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer t1");
    expect(from).toHaveBeenCalledWith(REPORT_PHOTO_BUCKET);
    expect(upload.mock.calls.map(([key]) => key)).toEqual([`org1/reports/${REPORT_ID}/0.jpg`, `org1/reports/${REPORT_ID}/1.jpg`]);
    expect(upload.mock.calls[0][2]).toEqual({ contentType: "image/jpeg", upsert: false });
    expect(readFile).toHaveBeenCalledWith("file:///a.jpg");
  });

  it("counts a photo that couldn't be opened or stored, and still sends the report", async () => {
    respond({ status: 200, body: { id: REPORT_ID } });
    const { safety, upload } = setUp({ uploads: [{ error: { message: "Payload too large", statusCode: "413" } }] });
    const result = await safety.reportMessage(viewer, report, [async () => "file:///a.jpg", async () => null]);
    expect(result).toEqual({ ok: true, photosNotSent: 2 });
    expect(upload).toHaveBeenCalledTimes(1);
  });

  it("counts a copy already stored by an earlier report of the same message as sent", async () => {
    respond({ status: 200, body: { id: REPORT_ID } });
    const { safety } = setUp({ uploads: [{ error: { message: "The resource already exists", statusCode: "409" } }] });
    const result = await safety.reportMessage(viewer, report, [async () => "file:///a.jpg", async () => "file:///b.jpg"]);
    expect(result).toEqual({ ok: true, photosNotSent: 0 });
  });

  it("uploads nothing when the route refuses, and says why", async () => {
    const { safety, upload } = setUp();
    respond({ status: 404, body: { error: "Couldn't report that message." } });
    await expect(safety.reportMessage(viewer, report, [])).resolves.toEqual({ ok: false, message: "Couldn’t report that message." });
    respond({ status: 500, body: { error: "Couldn't send the report." } });
    await expect(safety.reportMessage(viewer, report, [])).resolves.toEqual({ ok: false, message: "Couldn’t send the report. Try again." });
    respond({ status: 200, body: "<!doctype html><title>Sign in</title>" });
    await expect(safety.reportMessage(viewer, report, [])).resolves.toMatchObject({ message: expect.stringMatching(/Sign in again/) });
    expect(upload).not.toHaveBeenCalled();
  });

  it("asks to sign in again with no session, and to check the connection when the request fails", async () => {
    await expect(setUp({ token: "" }).safety.reportMessage(viewer, report, [])).resolves.toMatchObject({
      message: expect.stringMatching(/Sign in again/),
    });
    global.fetch = jest.fn(async () => {
      throw new TypeError("Network request failed");
    }) as unknown as typeof fetch;
    await expect(setUp().safety.reportMessage(viewer, report, [])).resolves.toEqual({
      ok: false,
      message: "Couldn't send the report. Check your connection and try again.",
    });
  });
});

describe("blocks", () => {
  it("reads the viewer's blocks", async () => {
    respond({ status: 200, body: { blocked: [{ profileId: "p1", blockedAt: "x" }, { profileId: 4 }] } });
    await expect(setUp().safety.blockedPeople(viewer)).resolves.toEqual(["p1"]);
  });

  it("throws a ReadError when the blocks can't be read", async () => {
    respond({ status: 500, body: { error: "x" } });
    await expect(setUp().safety.blockedPeople(viewer)).rejects.toBeInstanceOf(ReadError);
  });

  it("blocks with a POST and unblocks with a DELETE", async () => {
    const fetchMock = respond({ status: 200, body: { ok: true } });
    const { safety } = setUp();
    await expect(safety.blockPerson(viewer, "p1")).resolves.toEqual({ ok: true });
    await expect(safety.unblockPerson(viewer, "p1")).resolves.toEqual({ ok: true });
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/api\/messages\/blocks$/);
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({ profileId: "p1" });
    expect(fetchMock.mock.calls[1][0]).toMatch(/\/api\/messages\/blocks\/p1$/);
    expect(fetchMock.mock.calls[1][1]?.method).toBe("DELETE");
  });

  it("says a block or unblock didn't save, and treats the sign-in page as signed out", async () => {
    respond({ status: 500, body: { error: "x" } });
    await expect(setUp().safety.blockPerson(viewer, "p1")).resolves.toEqual({ ok: false, message: "Couldn't block that person. Try again." });
    respond({ status: 200, body: "<html></html>" });
    await expect(setUp().safety.unblockPerson(viewer, "p1")).resolves.toEqual({
      ok: false,
      message: "Couldn't unblock that person. Sign in again, then try again.",
    });
    expect(logError).toHaveBeenCalled();
  });
});

describe("reportPhotoKey", () => {
  it("is the layout the bucket's policy checks", () => {
    expect(reportPhotoKey("org1", REPORT_ID, 3)).toBe(`org1/reports/${REPORT_ID}/3.jpg`);
  });
});
