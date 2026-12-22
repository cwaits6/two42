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
  type WriteResult,
} from "./rsvpControlTestHelpers";
import type { RsvpStatus } from "@/lib/types";

let stub: RsvpClientStub;
vi.mock("@/lib/supabase/client", () => ({ createClient: () => stub.client }));
const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

const { EventAnswer } = await import("./EventAnswer");
const { RSVP_SAVE_FAILED } = await import("./useRsvp");

const HINT = "Choose who this reply is for.";
const person = (id: string, first_name: string) => ({ id, first_name, last_name: "Mockingham", preferred_name: null, suffix: null });
const HENRY = person("me", "Henry");
const CHLOE = person("c", "Chloe");
const SAM = person("s", "Sam");

type Statuses = Record<string, RsvpStatus | null>;
const block = (statuses: Statuses, people = [CHLOE, HENRY]) =>
  createElement(EventAnswer, { eventId: "event-1", occurrenceDate: "2031-11-02", userId: "me", people, statuses });
const open = (statuses: Statuses, people?: (typeof HENRY)[]) => mountControl(block(statuses, people));
const saved = (ids: string[], status?: RsvpStatus) => ({
  fn: "rsvp_set_for",
  args: {
    _event_id: "event-1",
    _occurrence_date: "2031-11-02",
    _profile_ids: ids,
    ...(status ? { _status: status } : {}),
  },
});

beforeEach(() => {
  stub = stubRsvpClient(writeSaved);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(async () => {
  await unmountControls();
  refresh.mockClear();
  vi.restoreAllMocks();
});

describe("EventAnswer when the page opens", () => {
  it("offers the household by full name, the member first, with only the member chosen", async () => {
    const view = await open({}, [SAM, HENRY, CHLOE]);
    expect(view.text()).toContain("Who is this reply for?");
    expect(view.people()).toEqual(["You", "Chloe Mockingham", "Sam Mockingham"]);
    expect(view.chosen()).toEqual(["You"]);
    expect(view.summary()).toEqual([]);
  });

  it("summarizes a spouse's answer while the member has none", async () => {
    const view = await open({ me: null, c: "yes" });
    expect(view.summary()).toEqual(["Going: Chloe"]);
    expect(view.chosen()).toEqual(["You"]);
    expect(view.pressed()).toEqual([]);
  });

  it("gives each answer its own line", async () => {
    const view = await open({ me: "yes", c: "no" });
    expect(view.summary()).toEqual(["Going: You", "Can't go: Chloe"]);
    expect(view.pressed()).toEqual(["Going"]);
  });
});

describe("EventAnswer for several people", () => {
  it("saves one tap for everyone chosen, and the summary follows without a re-read", async () => {
    const view = await open({});
    await view.click("Chloe Mockingham");
    await view.click("Going");
    expect(stub.writes).toEqual([saved(["me", "c"], "yes")]);
    expect(view.pressed()).toEqual(["Going"]);
    expect(view.summary()).toEqual(["Going: You and Chloe"]);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("shows no answer as chosen when theirs differ, and a tap sets it for both", async () => {
    const view = await open({ me: "yes", c: "no" });
    await view.click("Chloe Mockingham");
    expect(view.pressed()).toEqual([]);
    await view.click("Maybe");
    expect(stub.writes).toEqual([saved(["me", "c"], "maybe")]);
    expect(view.summary()).toEqual(["Maybe: You and Chloe"]);
  });

  it("clears the shown answer for everyone chosen", async () => {
    const view = await open({ me: "yes", c: "yes" });
    await view.click("Chloe Mockingham");
    expect(view.pressed()).toEqual(["Going"]);
    await view.click("Going");
    expect(stub.writes).toEqual([saved(["me", "c"])]);
    expect(view.pressed()).toEqual([]);
    expect(view.summary()).toEqual([]);
  });

  it("answers for the spouse alone and leaves the member's answer", async () => {
    const view = await open({ me: "no", c: null });
    await view.click("You");
    await view.click("Chloe Mockingham");
    await view.click("Going");
    expect(stub.writes).toEqual([saved(["c"], "yes")]);
    expect(view.summary()).toEqual(["Going: Chloe", "Can't go: You"]);
  });

  it("puts back every chosen person's own answer when the save fails", async () => {
    stub = stubRsvpClient(writeFailed);
    const view = await open({ me: "yes", c: "no" });
    await view.click("Chloe Mockingham");
    await view.click("Maybe");
    expect(view.summary()).toEqual(["Going: You", "Can't go: Chloe"]);
    expect(view.text()).toContain(RSVP_SAVE_FAILED);
    expect(refresh).not.toHaveBeenCalled();
  });

  it("follows a re-read and keeps who is chosen", async () => {
    const view = await open({ me: null, c: null });
    await view.click("Chloe Mockingham");
    await view.rerender(block({ me: "no", c: "no" }));
    expect(view.chosen()).toEqual(["You", "Chloe Mockingham"]);
    expect(view.pressed()).toEqual(["Can't go"]);
  });

  it("drops someone a re-read no longer offers from the next save", async () => {
    const view = await open({}, [HENRY, CHLOE, SAM]);
    await view.click("Chloe Mockingham");
    await view.rerender(block({}, [HENRY, SAM]));
    await view.click("Going");
    expect(stub.writes).toEqual([saved(["me"], "yes")]);
  });

  it("takes no second choice while a save is under way", async () => {
    let land: (result: WriteResult) => void = () => {};
    const held = new Promise<WriteResult>((resolve) => (land = resolve));
    const rpc = vi.fn(() => held);
    stub = { ...stub, client: { rpc } };
    const view = await open({});
    await view.click("Going");
    await view.click("Chloe Mockingham");
    await view.click("Maybe");
    expect(view.chosen()).toEqual(["You"]);
    expect(rpc).toHaveBeenCalledTimes(1);
    land(writeSaved());
  });
});

describe("EventAnswer with nobody chosen", () => {
  it("turns the replies off and says why", async () => {
    const view = await open({ me: "yes" });
    expect(view.text()).not.toContain(HINT);
    await view.click("You");
    expect(view.off()).toEqual(["Going", "Maybe", "Can't go"]);
    expect(view.pressed()).toEqual([]);
    expect(view.text()).toContain(HINT);
    await view.click("Going");
    expect(stub.writes).toEqual([]);
    expect(view.summary()).toEqual(["Going: You"]);
  });
});

describe("EventAnswer with nobody else to choose", () => {
  it("has no chooser and saves the member's own reply", async () => {
    const view = await open({ me: null }, [HENRY]);
    expect(view.people()).toEqual([]);
    expect(view.text()).not.toContain("Who is this reply for?");
    await view.click("Going");
    expect(stub.writes).toEqual([
      { fn: "rsvp_set", args: { _event_id: "event-1", _occurrence_date: "2031-11-02", _status: "yes" } },
    ]);
    expect(view.summary()).toEqual(["Going: You"]);
  });
});
