import type { SupabaseClient } from "@supabase/supabase-js";

import { servingAssign, servingCancel, servingChange, servingSignUp } from "./servingWrites";

const TEAM = "b0000000-0000-0000-0000-000000000001";
const ME = "a0000000-0000-0000-0000-000000000001";
const SPOUSE = "a0000000-0000-0000-0000-000000000002";
const TODAY = "2026-11-04";

function clientWith(token: string | null) {
  return {
    auth: { getSession: async () => ({ data: { session: token ? { access_token: token } : null }, error: null }) },
  } as unknown as SupabaseClient;
}

function respond(status: number, body: unknown, contentType = "application/json") {
  const fetchMock = jest.fn(async (_url: string, _init?: RequestInit) =>
    new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "Content-Type": contentType } }),
  );
  global.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

const input = { teamId: TEAM, date: "2026-11-08", attendeeIds: [ME, SPOUSE], extraDates: ["2026-11-15"], today: TODAY };
const booked = (date: string) => ({ date, signupId: `s-${date}`, created: true });

describe("servingSignUp", () => {
  it("posts the date, who is serving and the following dates as the member", async () => {
    const fetchMock = respond(200, { booked: [booked("2026-11-08"), booked("2026-11-15")], stopped: null });
    await expect(servingSignUp(clientWith("token"), input)).resolves.toEqual({
      ok: true,
      message: "You're signed up for Nov 8 and Nov 15.",
    });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/api\/serving\/signups$/);
    expect(init?.method).toBe("POST");
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer token");
    expect(JSON.parse(init?.body as string)).toEqual({
      groupId: TEAM,
      serviceDate: "2026-11-08",
      attendeeProfileIds: [ME, SPOUSE],
      extraDates: ["2026-11-15"],
    });
  });

  it.each([
    ["taken", "You're signed up for Nov 8. Nov 15 was just taken."],
    ["failed", "You're signed up for Nov 8. Nov 15 couldn't be booked."],
  ] as const)("says which following date was %s", async (reason, message) => {
    respond(200, { booked: [booked("2026-11-08")], stopped: { date: "2026-11-15", reason } });
    await expect(servingSignUp(clientWith("token"), input)).resolves.toEqual({ ok: true, message });
  });

  it.each([
    [409, "Someone just signed up for that date. Thank you anyway."],
    [401, "Couldn't sign you up. Sign in again, then try again."],
    [403, "Couldn't sign you up. You don't have permission to do that."],
    [429, "Couldn't sign you up. Wait a minute, then try again."],
    [400, "Couldn't sign you up. Try again."],
    [500, "Couldn't sign you up. Try again."],
  ])("answers a %i in the web's words", async (status, message) => {
    respond(status, { error: "An address someone typed" });
    await expect(servingSignUp(clientWith("token"), input)).resolves.toEqual({ ok: false, message });
  });

  it("does not take the sign-in page a refused request is redirected to as a booking", async () => {
    respond(200, "<!doctype html><title>Sign in</title>", "text/html");
    await expect(servingSignUp(clientWith("token"), input)).resolves.toEqual({
      ok: false,
      message: "Couldn't sign you up. Try again.",
    });
  });

  it("does not take an answer that booked nothing as a booking", async () => {
    respond(200, { booked: [], stopped: null });
    expect((await servingSignUp(clientWith("token"), input)).ok).toBe(false);
  });

  it("asks nothing without a session", async () => {
    const fetchMock = respond(200, {});
    await expect(servingSignUp(clientWith(null), input)).resolves.toEqual({
      ok: false,
      message: "Couldn't sign you up. Sign in again, then try again.",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("says to check the connection when the request never lands", async () => {
    global.fetch = jest.fn(async () => {
      throw new TypeError("Network request failed");
    }) as unknown as typeof fetch;
    await expect(servingSignUp(clientWith("token"), input)).resolves.toEqual({
      ok: false,
      message: "Couldn't sign you up. Check your connection and try again.",
    });
  });
});

describe("servingChange", () => {
  it("patches who is on the date", async () => {
    const fetchMock = respond(200, { added: 1, removed: 0 });
    await expect(servingChange(clientWith("token"), "s1", [ME])).resolves.toEqual({ ok: true, message: "Saved." });
    const [, init] = fetchMock.mock.calls[0];
    expect(init?.method).toBe("PATCH");
    expect(JSON.parse(init?.body as string)).toEqual({ signupId: "s1", attendeeProfileIds: [ME] });
  });

  it("fails in the web's words", async () => {
    respond(403, { error: "Forbidden" });
    await expect(servingChange(clientWith("token"), "s1", [ME])).resolves.toEqual({
      ok: false,
      message: "Couldn't change who's serving. You don't have permission to do that.",
    });
  });
});

describe("servingCancel", () => {
  it("deletes the sign-up", async () => {
    const fetchMock = respond(200, { success: true });
    await expect(servingCancel(clientWith("token"), "s1")).resolves.toEqual({ ok: true, message: "Serving cancelled." });
    const [, init] = fetchMock.mock.calls[0];
    expect(init?.method).toBe("DELETE");
    expect(JSON.parse(init?.body as string)).toEqual({ signupId: "s1" });
  });

  it("says the member is off the date when the route answers that someone stays on it", async () => {
    respond(200, { success: true, stays: ["Chloe Mockingham"] });
    await expect(servingCancel(clientWith("token"), "s1")).resolves.toEqual({ ok: true, message: "You're off this date." });
  });

  it("asks for a fresh read when the date changed under the cancel", async () => {
    respond(409, { error: "This date just changed. Reload the page and try again." });
    await expect(servingCancel(clientWith("token"), "s1")).resolves.toEqual({
      ok: false,
      message: "This date just changed. Pull down to refresh, then try again.",
    });
  });

  it("does not take another 200 as a cancel", async () => {
    respond(200, {});
    await expect(servingCancel(clientWith("token"), "s1")).resolves.toEqual({
      ok: false,
      message: "Couldn't cancel this serving. Try again.",
    });
  });
});

describe("servingAssign", () => {
  const open = { teamId: TEAM, date: "2026-11-08" };
  const taken = { ...open, signupId: "s1" };

  it("posts the team, the date and who serves", async () => {
    const fetchMock = respond(200, { signup: { id: "s9" } });
    await expect(servingAssign(clientWith("token"), open, [ME, SPOUSE])).resolves.toEqual({ ok: true, message: "" });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/api\/serving\/assignments$/);
    expect(init?.method).toBe("POST");
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer token");
    expect(JSON.parse(init?.body as string)).toEqual({ teamId: TEAM, serviceDate: "2026-11-08", profileIds: [ME, SPOUSE] });
  });

  it("patches the sign-up when changing who is on the date", async () => {
    const fetchMock = respond(200, { added: 0, removed: 1 });
    await expect(servingAssign(clientWith("token"), taken, [ME])).resolves.toEqual({ ok: true, message: "" });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/api\/serving\/assignments$/);
    expect(init?.method).toBe("PATCH");
    expect(JSON.parse(init?.body as string)).toEqual({ signupId: "s1", profileIds: [ME] });
  });

  it.each([
    [open, 409, "Someone is already on that date."],
    [open, 403, "Couldn't add them to the date. You don't have permission to do that."],
    [open, 400, "Couldn't add them to the date. Try again."],
    [taken, 403, "Couldn't change who's serving. They signed up themselves, or are no longer on the team."],
    [taken, 500, "Couldn't change who's serving. Try again."],
  ])("answers a refusal in the web's words, %#", async (input, status, message) => {
    respond(status, { error: "An address someone typed" });
    await expect(servingAssign(clientWith("token"), input, [ME])).resolves.toEqual({ ok: false, message });
  });

  it("does not take a page that isn't the route's as saved", async () => {
    respond(200, "<!doctype html><title>Sign in</title>", "text/html");
    expect((await servingAssign(clientWith("token"), open, [ME])).ok).toBe(false);
    respond(200, { signup: {} });
    expect((await servingAssign(clientWith("token"), taken, [ME])).ok).toBe(false);
  });

  it("asks nothing without a session, and says to check the connection when nothing answers", async () => {
    const fetchMock = respond(200, {});
    await expect(servingAssign(clientWith(null), open, [ME])).resolves.toEqual({
      ok: false,
      message: "Couldn't add them to the date. Sign in again, then try again.",
    });
    expect(fetchMock).not.toHaveBeenCalled();
    global.fetch = jest.fn(async () => {
      throw new TypeError("Network request failed");
    }) as unknown as typeof fetch;
    await expect(servingAssign(clientWith("token"), open, [ME])).resolves.toEqual({
      ok: false,
      message: "Couldn't add them to the date. Check your connection and try again.",
    });
  });
});
