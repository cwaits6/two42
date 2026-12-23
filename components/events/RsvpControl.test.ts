// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  mountControl,
  stubRsvpClient,
  unmountControls,
  writeFailed,
  writeSaved,
  type RsvpClientStub,
} from "./rsvpControlTestHelpers";
import { LATE_ANSWER, NO_DATE_SPOTS } from "@/lib/events/spots";

let stub: RsvpClientStub;
vi.mock("@/lib/supabase/client", () => ({ createClient: () => stub.client }));
const refresh = vi.fn();
const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push }) }));

const { RsvpControl } = await import("./RsvpControl");
const { RSVP_SAVE_FAILED } = await import("./useRsvp");

const ids = { eventId: "event-1", occurrenceDate: "2031-11-02", userId: "user-1" };
const save = (status: string, date = ids.occurrenceDate) => ({
  fn: "rsvp_set",
  args: { _event_id: "event-1", _occurrence_date: date, _status: status },
});
const clear = (date = ids.occurrenceDate) => ({
  fn: "rsvp_set",
  args: { _event_id: "event-1", _occurrence_date: date },
});

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(async () => {
  await unmountControls();
  refresh.mockClear();
  push.mockClear();
  vi.restoreAllMocks();
});

describe("RsvpControl when the write fails", () => {
  it("keeps the previous reply and tells the member", async () => {
    stub = stubRsvpClient(writeFailed);
    const view = await mountControl(createElement(RsvpControl, { ...ids, currentStatus: "maybe" }));
    await view.click("Going");
    expect(view.pressed()).toEqual(["Maybe"]);
    expect(view.text()).toContain(RSVP_SAVE_FAILED);
  });

  it("puts the reply back when clearing it fails", async () => {
    stub = stubRsvpClient(writeFailed);
    const view = await mountControl(createElement(RsvpControl, { ...ids, currentStatus: "yes" }));
    await view.click("Going");
    expect(stub.writes).toEqual([clear()]);
    expect(view.pressed()).toEqual(["Going"]);
    expect(view.text()).toContain(RSVP_SAVE_FAILED);
  });
});

describe("RsvpControl on an event whose Going needs its page", () => {
  const formHref = "/g/b/calendar/e?answer=yes";

  it("goes there on Going and saves nothing", async () => {
    stub = stubRsvpClient(writeSaved);
    const view = await mountControl(createElement(RsvpControl, { ...ids, currentStatus: "maybe", formHref }));
    await view.click("Going");
    expect(push).toHaveBeenCalledWith(formHref);
    expect(stub.writes).toEqual([]);
    expect(view.pressed()).toEqual(["Maybe"]);
  });

  it("still saves any other answer here, and clears Going here", async () => {
    stub = stubRsvpClient(writeSaved);
    const view = await mountControl(createElement(RsvpControl, { ...ids, currentStatus: "yes", formHref }));
    await view.click("Going");
    await view.click("Can't go");
    expect(stub.writes).toEqual([clear(), save("no")]);
    expect(push).not.toHaveBeenCalled();
  });
});

describe("RsvpControl when the write saves", () => {
  it("saves the reply for the date shown", async () => {
    stub = stubRsvpClient(writeSaved);
    const view = await mountControl(createElement(RsvpControl, { ...ids, currentStatus: null }));
    await view.click("Going");
    expect(stub.writes).toEqual([save("yes")]);
    expect(view.pressed()).toEqual(["Going"]);
    expect(view.text()).not.toContain(RSVP_SAVE_FAILED);
  });

  it("clears the reply for that date when the current one is chosen", async () => {
    stub = stubRsvpClient(writeSaved);
    const view = await mountControl(createElement(RsvpControl, { ...ids, currentStatus: "yes" }));
    await view.click("Going");
    expect(stub.writes).toEqual([clear()]);
    expect(view.pressed()).toEqual([]);
  });

  it("drops the message once a retry saves", async () => {
    let result = writeFailed;
    stub = stubRsvpClient(() => result());
    const view = await mountControl(createElement(RsvpControl, { ...ids, currentStatus: null }));
    await view.click("Going");
    expect(view.text()).toContain(RSVP_SAVE_FAILED);
    result = writeSaved;
    await view.click("Going");
    expect(view.pressed()).toEqual(["Going"]);
    expect(view.text()).not.toContain(RSVP_SAVE_FAILED);
  });
});

describe("RsvpControl on two dates of one event", () => {
  it("keeps a failure to that date", async () => {
    let result = writeSaved;
    stub = stubRsvpClient(() => result());
    const first = await mountControl(createElement(RsvpControl, { ...ids, currentStatus: "yes" }));
    const second = await mountControl(
      createElement(RsvpControl, { ...ids, occurrenceDate: "2031-11-09", currentStatus: null }),
    );
    await second.click("Can't go");
    result = writeFailed;
    await first.click("Maybe");
    expect(stub.writes).toEqual([save("no", "2031-11-09"), save("maybe")]);
    expect(first.text()).toContain(RSVP_SAVE_FAILED);
    expect(second.pressed()).toEqual(["Can't go"]);
    expect(second.text()).not.toContain(RSVP_SAVE_FAILED);
  });

  it("re-reads the page after a save, and each date shows what the read returns", async () => {
    stub = stubRsvpClient(writeSaved);
    const first = await mountControl(createElement(RsvpControl, { ...ids, currentStatus: "yes" }));
    const second = await mountControl(
      createElement(RsvpControl, { ...ids, occurrenceDate: "2031-11-09", currentStatus: null }),
    );
    await second.click("Can't go");
    expect(refresh).toHaveBeenCalledTimes(1);
    await first.rerender(createElement(RsvpControl, { ...ids, currentStatus: null }));
    await second.rerender(createElement(RsvpControl, { ...ids, occurrenceDate: "2031-11-09", currentStatus: "no" }));
    expect(first.pressed()).toEqual([]);
    expect(second.pressed()).toEqual(["Can't go"]);
  });

  it("does not re-read the page after a failed save", async () => {
    stub = stubRsvpClient(writeFailed);
    const view = await mountControl(createElement(RsvpControl, { ...ids, currentStatus: null }));
    await view.click("Going");
    expect(refresh).not.toHaveBeenCalled();
  });
});

describe("RsvpControl", () => {
  it.each(["default", "primary"] as const)("offers the same three replies on the %s tone", async (tone) => {
    stub = stubRsvpClient(writeSaved);
    const view = await mountControl(createElement(RsvpControl, { ...ids, currentStatus: null, tone }));
    expect(view.labels()).toEqual(["Going", "Maybe", "Can't go"]);
    await view.click("Can't go");
    expect(stub.writes).toEqual([save("no")]);
    expect(view.pressed()).toEqual(["Can't go"]);
  });

  it("marks the chosen reply with a check, not color alone", async () => {
    stub = stubRsvpClient(writeSaved);
    const view = await mountControl(createElement(RsvpControl, { ...ids, currentStatus: "maybe" }));
    expect(view.checked()).toEqual(["Maybe"]);
  });
});

describe("RsvpControl on a date with a limit or a reply-by date", () => {
  const position = { event_id: "event-1", occurrence_date: ids.occurrenceDate, profile_id: "user-1", first_name: "Ada", position: 2, from_series: false };
  const full = { ...NO_DATE_SPOTS, limited: true, left: 0 };

  it("shows the spots left and the member's place", async () => {
    const view = await mountControl(
      createElement(RsvpControl, { ...ids, currentStatus: "yes", isWaiting: true, spots: { ...full, positions: [position] } }),
    );
    expect([view.facts(), view.place()]).toEqual([["Full"], ["You're number 2 on the waiting list."]]);
  });

  it("claims no spot for a Going until the page is read again", async () => {
    stub = stubRsvpClient(writeSaved);
    const view = await mountControl(createElement(RsvpControl, { ...ids, currentStatus: null, spots: full }));
    await view.click("Going");
    expect(view.pressed()).toEqual(["Going"]);
    expect(view.text()).not.toContain("You're going.");
    await view.rerender(createElement(RsvpControl, { ...ids, currentStatus: "yes", isWaiting: true, spots: { ...full, positions: [position] } }));
    expect(view.place()).toEqual(["You're number 2 on the waiting list."]);
  });

  it("leaves Can't go and the answer held once replies close", async () => {
    const spots = { ...NO_DATE_SPOTS, replyBy: "Friday, October 31 at 5:00 PM", closed: true };
    const maybe = await mountControl(createElement(RsvpControl, { ...ids, currentStatus: "maybe", spots }));
    expect(maybe.off()).toEqual(["Going"]);
    const host = await mountControl(createElement(RsvpControl, { ...ids, currentStatus: null, spots: { ...spots, isHost: true } }));
    expect(host.off()).toEqual([]);
  });

  it("says replies are closed when the database refuses a late answer", async () => {
    stub = stubRsvpClient(() => ({ data: null, error: { message: "closed", code: "RC001" } }));
    const view = await mountControl(createElement(RsvpControl, { ...ids, currentStatus: null }));
    await view.click("Maybe");
    expect(view.text()).toContain(LATE_ANSWER);
  });
});
