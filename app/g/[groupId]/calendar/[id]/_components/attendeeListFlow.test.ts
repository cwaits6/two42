import { afterEach, describe, expect, it, vi } from "vitest";
import { attendeeListPath, readAttendeeFile, readAttendeePaper } from "./attendeeListFlow";

const OF = { groupId: "g1", eventId: "e1", date: "2026-10-04" };
const csv = (body: string, headers: Record<string, string> = {}) =>
  new Response(body, { headers: { "Content-Type": "text/csv; charset=utf-8", ...headers } });
const answer = (response: Response | Error) => {
  const fetcher = vi.fn(async () => {
    if (response instanceof Error) throw response;
    return response;
  });
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
};
afterEach(() => vi.unstubAllGlobals());

describe("readAttendeeFile", () => {
  it("keeps the file's bytes and name, and asks for no older copy", async () => {
    const fetcher = answer(csv("\uFEFFName\r\nZoë", { "Content-Disposition": 'attachment; filename="attendee-list-fall-picnic-2026-10-04.csv"' }));
    const read = await readAttendeeFile(OF);
    if (!read.ok) throw new Error(read.message);
    expect(read.value.name).toBe("attendee-list-fall-picnic-2026-10-04.csv");
    expect([...new Uint8Array(await read.value.file.arrayBuffer()).slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(fetcher).toHaveBeenCalledWith("/api/groups/g1/events/e1/attendee-list?date=2026-10-04", { cache: "no-store" });
  });

  it("names a file whose own name can't be read by its date", async () => {
    answer(csv("Name", { "Content-Disposition": 'attachment; filename="../x.csv"' }));
    expect(await readAttendeeFile(OF)).toMatchObject({ value: { name: "attendee-list-2026-10-04.csv" } });
  });
});

describe("every way a list fails", () => {
  const AGAIN = "Couldn't make the attendee list. Try again.";
  const SIGN_IN = "Couldn't make the attendee list. Sign in again, then try again.";
  const signInPage = () => new Response("<html>", { headers: { "Content-Type": "text/html" } });
  it.each([
    ["signed out", () => new Response("", { status: 401 }), SIGN_IN],
    ["sent to the sign-in page", signInPage, SIGN_IN],
    ["no longer a host", () => new Response("", { status: 403 }), "Couldn't make the attendee list. You don't have permission to do that."],
    ["the event is gone", () => new Response("", { status: 404 }), AGAIN],
    ["a read failed", () => new Response("", { status: 500 }), AGAIN],
    ["no connection", () => new Error("offline"), "Couldn't make the attendee list. Check your connection and try again."],
  ])("%s", async (_what, response, message) => {
    answer(response());
    expect(await readAttendeeFile(OF)).toEqual({ ok: false, message });
    answer(response());
    expect(await readAttendeePaper(OF)).toEqual({ ok: false, message });
  });

  it("an answer that isn't a list prints nothing", async () => {
    answer(Response.json({}));
    expect(await readAttendeePaper(OF)).toEqual({ ok: false, message: AGAIN });
  });
});

it("asks for the paper by the same address", () => {
  expect(attendeeListPath(OF, "print")).toBe("/api/groups/g1/events/e1/attendee-list?date=2026-10-04&as=print");
});
