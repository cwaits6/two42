import { readFileSync } from "fs";
import { pathToFileURL } from "url";

import type { CalendarLinkToken } from "@/data/backend";
import { webcalUrl } from "@/screens/supperClub/calendarLink";

import { createLinkTokens, eventUrl, feedUrl } from "./subscribeLinks";

const REPO = new URL("../../../../", pathToFileURL(`${__dirname}/`));
const web = (path: string) => readFileSync(new URL(path, REPO), "utf8");

const TOKEN = "3f0c2a52-8a4e-4f0b-9c55-0d6a1a2b3c4d";
const GROUP = "c0000000-0000-0000-0000-00000000000a";
const EVENT = "e0000000-0000-0000-0000-000000000001";

/** The web address in the web's feedLinks(), as components/events/SubscribeDialog.tsx writes it. */
function webFeed(origin: string, token: string, groupId?: string): string {
  const url = new URL("/api/calendar/feed.ics", origin);
  url.searchParams.set("token", token);
  if (groupId) url.searchParams.set("group", groupId);
  return url.toString();
}

describe("calendar subscription links", () => {
  it.each(["https://two42.io", "https://two42.io/", "http://localhost:3100"])("match the web's for %s", (origin) => {
    expect(feedUrl(origin, TOKEN)).toBe(webFeed(origin, TOKEN));
    expect(feedUrl(origin, TOKEN, GROUP)).toBe(webFeed(origin, TOKEN, GROUP));
    const { host, protocol } = new URL(origin);
    expect(webcalUrl(feedUrl(origin, TOKEN, GROUP))).toBe(`webcal://${host}/api/calendar/feed.ics?token=${TOKEN}&group=${GROUP}`);
    expect(eventUrl(origin, TOKEN, EVENT)).toBe(`${protocol}//${host}/api/events/${EVENT}/ics?token=${TOKEN}`);
    expect(webcalUrl(eventUrl(origin, TOKEN, EVENT))).toBe(`webcal://${host}/api/events/${EVENT}/ics?token=${TOKEN}`);
  });

  it("are built the way the web still builds them", () => {
    const dialog = web("components/events/SubscribeDialog.tsx");
    expect(dialog).toContain('new URL("/api/calendar/feed.ics", origin)');
    expect(dialog).toContain('url.searchParams.set("token", token)');
    expect(dialog).toContain('url.searchParams.set("group", groupId)');
    expect(dialog).toContain('https.replace(/^https?:/, "webcal:")');
    expect(web("components/events/SubscribeToEventButton.tsx")).toContain(
      "`webcal://${window.location.host}/api/events/${eventId}/ics?token=${token}`",
    );
  });

  it("carry the web's warning and choices in the sheet", () => {
    const page = web("components/events/EventsPageClient.tsx");
    const sheet = web("mobile/src/app/(member)/subscribe-calendar.tsx");
    for (const copy of [
      "A new link replaces your earlier one, and the earlier link stops working.",
      "All my groups",
      "Subscribe",
    ]) {
      expect(page).toContain(copy);
      expect(sheet).toContain(copy);
    }
    const dialog = web("components/events/SubscribeDialog.tsx");
    for (const copy of ["Preparing your link…", "Try again"]) {
      expect(dialog).toContain(copy);
      expect(sheet).toContain(copy);
    }
  });
});

describe("the link token", () => {
  const made = (token: string): CalendarLinkToken => ({ ok: true, token });

  it("is asked for once and shared by every choice, since a second would stop the first link", async () => {
    const request = jest.fn(async () => made(TOKEN));
    const tokens = createLinkTokens(request);
    expect(await Promise.all([tokens.get("u1"), tokens.get("u1")])).toEqual([made(TOKEN), made(TOKEN)]);
    expect(await tokens.get("u1")).toEqual(made(TOKEN));
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("is asked for again after a failure", async () => {
    const request = jest
      .fn<Promise<CalendarLinkToken>, []>()
      .mockResolvedValueOnce({ ok: false, message: "Couldn't create your calendar link. Try again." })
      .mockResolvedValueOnce(made(TOKEN));
    const tokens = createLinkTokens(request);
    expect((await tokens.get("u1")).ok).toBe(false);
    expect(await tokens.get("u1")).toEqual(made(TOKEN));
  });

  it("is never handed to another member", async () => {
    const request = jest.fn<Promise<CalendarLinkToken>, []>().mockResolvedValueOnce(made("first")).mockResolvedValueOnce(made("second"));
    const tokens = createLinkTokens(request);
    expect(await tokens.get("u1")).toEqual(made("first"));
    expect(await tokens.get("u2")).toEqual(made("second"));
  });

  it("is kept for a member who signs in again after another, since a new one would stop their link", async () => {
    const request = jest.fn<Promise<CalendarLinkToken>, []>().mockResolvedValueOnce(made("first")).mockResolvedValueOnce(made("second"));
    const tokens = createLinkTokens(request);
    await tokens.get("u1");
    await tokens.get("u2");
    expect(await tokens.get("u1")).toEqual(made("first"));
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("reads a request that throws as a failure", async () => {
    const tokens = createLinkTokens(async () => {
      throw new Error("boom");
    });
    expect(await tokens.get("u1")).toEqual({ ok: false, message: "Couldn't create your calendar link. Try again." });
  });

  it("is asked for again once a link made on the web has replaced it", async () => {
    const request = jest.fn<Promise<CalendarLinkToken>, []>().mockResolvedValueOnce(made("first")).mockResolvedValueOnce(made("second"));
    const tokens = createLinkTokens(request);
    await tokens.get("u1");
    expect(await tokens.get("u1", async (token) => token !== "first")).toEqual(made("second"));
    expect(await tokens.get("u1", async () => true)).toEqual(made("second"));
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("hands back the newer token when another choice replaced it during the check", async () => {
    const request = jest.fn<Promise<CalendarLinkToken>, []>().mockResolvedValueOnce(made("first")).mockResolvedValueOnce(made("second"));
    const tokens = createLinkTokens(request);
    await tokens.get("u1");
    let release!: (current: boolean) => void;
    const slow = tokens.get("u1", () => new Promise<boolean>((resolve) => (release = resolve)));
    await Promise.resolve();
    expect(await tokens.get("u1", async () => false)).toEqual(made("second"));
    release(true);
    expect(await slow).toEqual(made("second"));
  });
});
