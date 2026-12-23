// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mountControl, stubRsvpClient, unmountControls, writeFailed, writeSaved, type RsvpClientStub } from "./rsvpControlTestHelpers";

let stub: RsvpClientStub;
vi.mock("@/lib/supabase/client", () => ({ createClient: () => stub.client }));
const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push }) }));

const { EveryDateControl } = await import("./EveryDateControl");

const GOING = "Going to every date";
const CANT_GO = "Can't go to every date";
const answer = (profile_id: string, first_name: string | null, status: string) => ({ event_id: "e", profile_id, first_name, status });
const open = (answers: ReturnType<typeof answer>[] = [], formHref?: string) =>
  mountControl(createElement(EveryDateControl, { eventId: "e", userId: "me", answers, timeZone: "UTC", formHref }));
const saved = (status?: string) => ({
  fn: "rsvp_set_every_date",
  args: { _event_id: "e", _profile_ids: ["me"], ...(status ? { _status: status } : {}) },
});

beforeEach(() => {
  stub = stubRsvpClient(writeSaved);
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(async () => {
  await unmountControls();
  push.mockClear();
  vi.restoreAllMocks();
});

describe("EveryDateControl in List", () => {
  it("saves the member's own answer with one tap, whatever their household's is", async () => {
    const view = await open([answer("c", "Chloe", "yes")]);
    expect(view.pressed()).toEqual([]);
    await view.click(CANT_GO);
    expect(stub.writes).toEqual([saved("no")]);
    expect(view.pressed()).toEqual([CANT_GO]);
    expect(view.everyDate()).toEqual(["Going to every date: Chloe", "Can't go to every date: You"]);
  });

  it("clears only the member's when they select it again", async () => {
    const view = await open([answer("me", "Henry", "yes"), answer("c", "Chloe", "yes")]);
    expect(view.pressed()).toEqual([GOING]);
    expect(view.everyDate()).toEqual(["Going to every date: You and Chloe"]);
    await view.click(GOING);
    expect(stub.writes).toEqual([saved()]);
    expect(view.everyDate()).toEqual(["Going to every date: Chloe"]);
  });

  it("goes to the event's page for Going when the event asks for anything, and still clears and says no here", async () => {
    const view = await open([], "/g/b/calendar/e?answer=every");
    await view.click(GOING);
    expect(push).toHaveBeenCalledWith("/g/b/calendar/e?answer=every");
    expect(stub.writes).toEqual([]);
    await view.click(CANT_GO);
    expect(stub.writes).toEqual([saved("no")]);
    await unmountControls();
    await (await open([answer("me", "Henry", "yes")], "/x")).click(GOING);
    expect(stub.writes.at(-1)).toEqual(saved());
  });

  it("goes back to what it showed when the save fails", async () => {
    stub = stubRsvpClient(writeFailed);
    const view = await open([answer("me", "Henry", "no")]);
    await view.click(GOING);
    expect(view.pressed()).toEqual([CANT_GO]);
    expect(view.alerts()).toEqual(["Couldn't save your reply. Try again."]);
  });
});
