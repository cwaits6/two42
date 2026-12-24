// @vitest-environment jsdom
import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mountControl, unmountControls } from "@/components/events/rsvpControlTestHelpers";

type Result = { data: unknown; error: { code: string } | null };
let email: Result;
let counted: (choice: string) => Promise<Result> | Result;
const refresh = vi.fn();
const toast = { success: vi.fn(), warning: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/log", () => ({ logError: vi.fn() }));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    rpc: async (fn: string, args: { _choice: string }) => (fn === "get_own_email" ? email : counted(args._choice)),
  }),
}));

const { SendMessage } = await import("./SendMessage");

const fetchMock = vi.fn();
const answer = (body: unknown, status = 200) => fetchMock.mockResolvedValueOnce(Response.json(body, { status }));
const count = (people: number, unreachable = 0): Result => ({ data: [{ people, unreachable }], error: null });

// The form is drawn outside the button's own container.
const buttons = () => Array.from(document.querySelectorAll("button"));
const button = (label: string) => {
  const found = buttons().find((b) => b.textContent?.trim() === label);
  if (!found) throw new Error(`No button "${label}" among ${buttons().map((b) => b.textContent)}`);
  return found;
};
const click = (label: string) => act(async () => button(label).click());
const text = () => document.body.textContent ?? "";
const field = () => document.querySelector("textarea")!;
async function type(value: string) {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field(), value);
  await act(async () => {
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const sentBody = (n: number) => JSON.parse(fetchMock.mock.calls[n][1].body) as Record<string, string>;

async function open(props: { hasWaitingList?: boolean } = {}) {
  await mountControl(
    createElement(SendMessage, {
      eventId: "e1",
      date: "2027-01-10",
      title: "Potluck",
      dateLabel: "Sunday, January 10",
      hasWaitingList: false,
      ...props,
    }),
  );
  await click("Send a message");
}

beforeEach(() => {
  email = { data: "leah@hillside.church", error: null };
  counted = () => count(8, 1);
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  refresh.mockClear();
  toast.success.mockClear();
  toast.warning.mockClear();
});
afterEach(async () => {
  await unmountControls();
  vi.unstubAllGlobals();
});

describe("SendMessage", () => {
  it("names the event and the date, with nothing picked and nothing to send", async () => {
    await open();
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Potluck");
    expect(text()).toContain("Sunday, January 10");
    expect(text()).toContain("leah@hillside.church");
    expect(buttons().filter((b) => b.getAttribute("aria-pressed") === "true")).toEqual([]);
    expect(button("Send").disabled).toBe(true);
    expect(field().maxLength).toBe(1000);
  });

  it("counts the people picked, and sends once there is a message", async () => {
    await open();
    await click("No reply yet");
    expect(text()).toContain("8 people will get this.");
    expect(text()).toContain("1 more can't be reached by email or phone.");
    expect(button("Send to 8 people").disabled).toBe(true);
    await type("Bring a chair");
    answer({ sent: 8, waiting: 0, missed: 0 });
    await click("Send to 8 people");
    expect(fetchMock.mock.calls[0][0]).toBe("/api/events/e1/messages");
    expect(sentBody(0)).toMatchObject({ date: "2027-01-10", choice: "no_reply", message: "Bring a chair" });
    expect(toast.success).toHaveBeenCalledWith("Sent to 8 people.");
    expect(refresh).toHaveBeenCalledOnce();
    expect(document.querySelector("textarea")).toBeNull();
  });

  it("keeps the newest choice's number when an earlier count answers late", async () => {
    let late!: (r: Result) => void;
    counted = (choice) => (choice === "going" ? new Promise<Result>((resolve) => (late = resolve)) : count(3));
    await open();
    await click("Going");
    await click("Maybe");
    await act(async () => late(count(20)));
    expect(text()).toContain("3 people will get this.");
    expect(text()).not.toContain("20 people");
  });

  it("can't send to no one", async () => {
    counted = () => count(0, 2);
    await open();
    await type("Hi");
    await click("Can't go");
    expect(text()).toContain("No one here can be reached by email or phone.");
    expect(button("Send").disabled).toBe(true);
  });

  it("offers to count again when the count fails", async () => {
    counted = () => ({ data: null, error: { code: "57014" } });
    await open();
    await click("Everyone");
    counted = () => count(4);
    await click("Try again");
    expect(text()).toContain("4 people will get this.");
  });

  it("says why a host with no address can't send", async () => {
    email = { data: null, error: null };
    await open();
    await click("Everyone");
    await type("Hi");
    expect(document.querySelector('[role="alert"]')?.textContent).toMatch(/email address/);
    expect(button("Send to 8 people").disabled).toBe(true);
  });

  it("says Everyone leaves out the waiting list only when there is one", async () => {
    await open({ hasWaitingList: true });
    expect(text()).not.toMatch(/waiting list/i);
    await click("Everyone");
    expect(text()).toMatch(/waiting list/i);
  });

  it("keeps the text and the same request after a failed send, and a new request for changed text", async () => {
    await open();
    await click("Maybe");
    await type("Hi");
    answer({}, 502);
    await click("Send to 8 people");
    expect(field().value).toBe("Hi");
    expect(document.querySelectorAll('[role="alert"]')[0].textContent).not.toBe("");
    answer({}, 502);
    await click("Send to 8 people");
    await type("Hi all");
    answer({ sent: 7, waiting: 0, missed: 1 });
    await click("Send to 8 people");
    expect(sentBody(1).requestId).toBe(sentBody(0).requestId);
    expect(sentBody(2).requestId).not.toBe(sentBody(0).requestId);
    expect(toast.warning).toHaveBeenCalledWith("Sent to 7 people. 1 person didn't get it.");
  });

  it("stays open with the new number when nobody is left to send to", async () => {
    await open();
    await click("Maybe");
    await type("Hi");
    answer({ nobody: true, unreachable: 0 });
    await click("Send to 8 people");
    expect(text()).toContain("No one is in this list.");
    expect(field().value).toBe("Hi");
  });

  it("asks before a written message is lost, and not for an empty one", async () => {
    await open();
    await type("Hi");
    await click("Close");
    expect(field().value).toBe("Hi");
    const leave = (await import("@/lib/events/hostMessages")).CLOSE_LEAVE;
    await click(leave);
    expect(document.querySelector("textarea")).toBeNull();
    await click("Send a message");
    expect(field().value).toBe("");
    await click("Close");
    expect(document.querySelector("textarea")).toBeNull();
  });
});
