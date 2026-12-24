// @vitest-environment jsdom
import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mountControl, stubRsvpClient, unmountControls, writeFailed, writeSaved, type WriteResult } from "@/components/events/rsvpControlTestHelpers";
import type { AnswerNoticesState } from "@/lib/events/answerNotices";

let stub: ReturnType<typeof stubRsvpClient>;
let results: WriteResult[];
const refresh = vi.fn();
vi.mock("@/lib/supabase/client", () => ({ createClient: () => stub.client }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

const { AnswerNotices } = await import("./AnswerNotices");

const FAILED = "Couldn't save your choice. Try again.";

async function show(over: Partial<AnswerNoticesState> = {}) {
  const initial: AnswerNoticesState = { choice: "daily", push: true, email: false, repeats: false, ...over };
  const view = await mountControl(createElement(AnswerNotices, { eventId: "e1", initial }));
  const buttons = () => Array.from(document.querySelectorAll("button"));
  return {
    refreshed: (choice: AnswerNoticesState["choice"]) =>
      view.rerender(createElement(AnswerNotices, { eventId: "e1", initial: { ...initial, choice } })),
    text: () => document.body.textContent,
    pressed: () => buttons().filter((b) => b.getAttribute("aria-pressed") === "true").map((b) => b.textContent),
    press: (...labels: string[]) =>
      act(async () => labels.forEach((label) => buttons().find((b) => b.textContent === label)!.click())),
  };
}

beforeEach(() => {
  results = [];
  stub = stubRsvpClient(() => results.shift() ?? writeSaved());
  refresh.mockClear();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => unmountControls());

describe("AnswerNotices", () => {
  it("saves a choice as soon as it is made", async () => {
    const view = await show();
    expect(view.pressed()).toEqual(["Once a day"]);
    await view.press("Each answer");
    expect(view.pressed()).toEqual(["Each answer"]);
    expect(stub.writes).toEqual([{ fn: "event_answer_choice_set", args: { _event_id: "e1", _choice: "each" } }]);
    expect(refresh).toHaveBeenCalledOnce();
    await view.press("Each answer");
    expect(stub.writes).toHaveLength(1);
  });

  it("goes back to the saved choice when the save fails, and says so until the next one", async () => {
    const view = await show();
    results = [writeFailed()];
    await view.press("Off");
    expect(view.pressed()).toEqual(["Once a day"]);
    expect(view.text()).toContain(FAILED);
    await view.press("Off");
    expect(view.pressed()).toEqual(["Off"]);
    expect(view.text()).not.toContain(FAILED);
  });

  it("saves the last of several choices last, and falls back to the last one saved", async () => {
    const view = await show();
    results = [writeSaved(), writeFailed()];
    await view.press("Each answer", "Off");
    expect(stub.writes.map((w) => w.args._choice)).toEqual(["each", "off"]);
    expect(view.pressed()).toEqual(["Each answer"]);
    expect(view.text()).toContain(FAILED);
  });

  it("keeps a later pick of the same choice when an earlier save of it fails", async () => {
    const view = await show();
    results = [writeFailed()];
    await view.press("Each answer", "Off", "Each answer");
    expect(view.pressed()).toEqual(["Each answer"]);
    expect(view.text()).not.toContain(FAILED);
  });

  it("shows a choice a refresh brings from elsewhere", async () => {
    const view = await show();
    await view.refreshed("off");
    expect(view.pressed()).toEqual(["Off"]);
    await view.press("Once a day");
    expect(stub.writes.map((w) => w.args._choice)).toEqual(["daily"]);
  });

  it("says how a notice reaches the host, linked to the switches, and nothing of it when Off", async () => {
    const view = await show();
    expect(view.text()).toContain("To get an email when we can't reach your phone, turn on Email in Settings.");
    expect(document.querySelector("a")?.getAttribute("href")).toBe("/settings#event-notices");
    expect(view.text()).toContain("Only for you. Other hosts choose their own.");
    expect(view.text()).not.toContain("For every date");
    await view.press("Off");
    expect(view.text()).not.toContain("You get");
  });

  it("says that a repeating event has one choice for every date", async () => {
    expect((await show({ repeats: true, email: true })).text()).toContain("For every date of this event.");
    expect(document.querySelector("a")).toBeNull();
  });
});
