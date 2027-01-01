import { logError, logWarn } from "@/log";

import { ReadError } from "./backend";
import { createSupabaseChurchReports, type ReportRef } from "./churchReports";
import { recordingClient, respond, SIGN_IN_PAGE } from "./testing/recordingClient";

jest.mock("@/config", () => ({ webUrl: (p: string) => `https://two42.io${p}` }));

const SECRET = "Words nobody else should read";
const answer = {
  reports: [{ id: "r1", reported_text: SECRET }],
  removed: [],
  content: [],
  deletedContent: [],
  photos: { r1: ["https://signed/secret-link"] },
  contentPhotos: {},
};
const backend = (token: string | null = "token") => createSupabaseChurchReports(recordingClient({}, { token }).client);
const message: ReportRef = { id: "r1", kind: "message" };
const comment: ReportRef = { id: "c1", kind: "prayer_comment" };
const offline = () => {
  global.fetch = jest.fn(async () => {
    throw new TypeError("Network request failed");
  }) as unknown as typeof fetch;
};
const logged = () => JSON.stringify([...jest.mocked(logError).mock.calls, ...jest.mocked(logWarn).mock.calls]);

beforeEach(() => jest.clearAllMocks());

describe("churchReports", () => {
  it("reads the web's route as the signed-in member", async () => {
    const fetchMock = respond(200, answer);
    await expect(backend().churchReports()).resolves.toEqual(answer);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://two42.io/api/admin/reports");
    expect(JSON.stringify(init?.headers)).toContain("Bearer token");
  });

  it.each([
    ["the sign-in page", 200, SIGN_IN_PAGE],
    ["a body with a list missing", 200, { ...answer, removed: undefined }],
    ["a refusal", 403, { error: "Forbidden" }],
    ["a server failure", 500, { error: "Couldn't load reports." }],
    ["an older server without the route", 404, "<!doctype html>"],
  ])("fails, never reads as no reports, on %s", async (_name, status, body) => {
    respond(status, body);
    await expect(backend().churchReports()).rejects.toBeInstanceOf(ReadError);
  });

  it("fails with no session or no network", async () => {
    await expect(backend(null).churchReports()).rejects.toBeInstanceOf(ReadError);
    offline();
    await expect(backend().churchReports()).rejects.toBeInstanceOf(ReadError);
  });

  it("logs nothing of what was reported, and no photo link", async () => {
    respond(200, { ...answer, removed: undefined });
    await expect(backend().churchReports()).rejects.toThrow();
    respond(500, { ...answer, error: SECRET });
    await expect(backend().churchReports()).rejects.toThrow();
    expect(logError).toHaveBeenCalledTimes(2);
    expect(logged()).not.toContain(SECRET);
    expect(logged()).not.toContain("secret-link");
  });
});

describe("acting on a report", () => {
  it.each([
    ["dismisses a message's report", "dismissChurchReport", message, "/api/admin/reports/r1/dismiss"],
    ["dismisses a comment's report", "dismissChurchReport", comment, "/api/admin/reports/content/c1/dismiss"],
    ["deletes a message", "deleteReported", message, "/api/admin/reports/r1/remove"],
    ["deletes a comment", "deleteReported", comment, "/api/admin/reports/content/c1/delete"],
  ] as const)("%s through the web's own route", async (_name, action, report, path) => {
    const fetchMock = respond(200, { ok: true, deleted: true });
    await expect(backend()[action](report)).resolves.toMatchObject({ ok: true });
    expect(fetchMock.mock.calls[0][0]).toBe(`https://two42.io${path}`);
    expect(fetchMock.mock.calls[0][1]?.method).toBe("POST");
  });

  it("counts a report someone else closed first as dismissed", async () => {
    respond(404, { error: "Couldn't dismiss the report." });
    await expect(backend().dismissChurchReport(message)).resolves.toEqual({ ok: true });
  });

  it("tells a delete apart from a report already closed and a post already gone", async () => {
    respond(200, { ok: true, deleted: true });
    await expect(backend().deleteReported(comment)).resolves.toEqual({ ok: true, outcome: "deleted" });
    respond(200, { ok: true });
    await expect(backend().deleteReported(message)).resolves.toEqual({ ok: true, outcome: "deleted" });
    respond(200, { ok: true, deleted: false });
    await expect(backend().deleteReported(comment)).resolves.toEqual({ ok: true, outcome: "gone" });
    respond(404, { error: "Couldn't delete it." });
    await expect(backend().deleteReported(comment)).resolves.toEqual({ ok: true, outcome: "closed" });
  });

  it.each([
    [200, SIGN_IN_PAGE, "Sign in again, then try again."],
    [401, {}, "Sign in again, then try again."],
    [403, {}, "You don't have permission to do that."],
    [500, {}, "Try again."],
  ])("says in the web's words why it failed on a %i", async (status, body, next) => {
    respond(status, body);
    await expect(backend().dismissChurchReport(message)).resolves.toEqual({ ok: false, message: `Couldn't dismiss the report. ${next}` });
    respond(status, body);
    await expect(backend().deleteReported(message)).resolves.toEqual({ ok: false, message: `Couldn't delete the message. ${next}` });
    respond(status, body);
    await expect(backend().deleteReported({ id: "p1", kind: "profile" })).resolves.toEqual({ ok: false, message: `Couldn't delete the photo. ${next}` });
  });

  it("says so with no network", async () => {
    offline();
    await expect(backend().deleteReported(comment)).resolves.toEqual({
      ok: false,
      message: "Couldn't delete the comment. Check your connection and try again.",
    });
  });
});
