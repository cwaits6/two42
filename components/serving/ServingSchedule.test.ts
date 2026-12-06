// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import type { ScheduleEntry } from "./ServingSchedule";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const { ServingSchedule } = await import("./ServingSchedule");

const TODAY = "2026-11-02";
const OPEN = "2026-11-08";
const ASSIGNED = "2026-11-15";
const SELF = "2026-11-22";

const entry = (date: string, id: string, who: string, assignedBy: string | null): ScheduleEntry => ({
  id,
  date,
  createdBy: who,
  attendeeIds: [who],
  label: who === "p-henry" ? "Henry Mockingham" : "Chloe Mockingham",
  ownLabel: "You",
  assignedBy,
});

const ENTRIES = {
  [ASSIGNED]: entry(ASSIGNED, "s-assigned", "p-henry", "p-leo"),
  [SELF]: entry(SELF, "s-self", "p-chloe", null),
};

const TEAM = [
  { id: "p-henry", name: "Henry Mockingham", hasLogin: true },
  { id: "p-nora", name: "Nora Nolan", hasLogin: false },
];

let root: Root;
const fetchMock = vi.fn();

beforeEach(() => {
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.error).mockClear();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

async function mount(viewer: { userId: string; canAssign: boolean; canManage: boolean }) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () =>
    root.render(
      createElement(ServingSchedule, {
        teamId: "t1",
        teamName: "Greeters",
        dates: [OPEN, ASSIGNED, SELF],
        today: TODAY,
        entries: ENTRIES,
        userId: viewer.userId,
        spouse: null,
        extraWeeks: 0,
        canSignUp: true,
        canManage: viewer.canManage,
        canAssign: viewer.canAssign,
        teamMembers: viewer.canAssign ? TEAM : undefined,
      }),
    ),
  );
}

const buttons = (text: string) =>
  [...document.querySelectorAll("button")].filter((b) => b.textContent?.trim() === text);
const labelled = (start: string) =>
  [...document.querySelectorAll("button")].filter((b) => b.getAttribute("aria-label")?.startsWith(start));

async function click(el: Element) {
  await act(async () => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

describe("ServingSchedule for a leader or team lead", () => {
  const LEAD = { userId: "p-leo", canAssign: true, canManage: true };

  it("offers Add someone on an open date and nowhere else", async () => {
    await mount(LEAD);
    const add = buttons("Add someone");
    expect(add).toHaveLength(1);
    expect(add[0].getAttribute("aria-label")).toBe("Add someone to Sun, Nov 8");
  });

  it("offers Change only on the date a leader filled", async () => {
    await mount(LEAD);
    const change = buttons("Change");
    expect(change).toHaveLength(1);
    expect(change[0].getAttribute("aria-label")).toBe("Change who is serving on Sun, Nov 15");
  });

  it("offers Change beside Cancel on a leader-filled date that is their own", async () => {
    await mount({ userId: "p-henry", canAssign: true, canManage: true });
    expect(buttons("Cancel")[0].getAttribute("aria-label")).toBe("Cancel serving for Sun, Nov 15");
    const change = buttons("Change");
    expect(change).toHaveLength(1);
    expect(change[0].getAttribute("aria-label")).toBe("Change who is serving on Sun, Nov 15");
  });

  it("offers Remove on both taken dates", async () => {
    await mount(LEAD);
    expect(labelled("Remove ")).toHaveLength(2);
  });

  it("lists only the team's members, marking one without an account", async () => {
    await mount(LEAD);
    await click(buttons("Add someone")[0]);
    const radios = [...document.querySelectorAll('[role="radiogroup"] label')].map((l) => l.textContent);
    expect(radios).toEqual(["Henry Mockingham", "Nora NolanNo account"]);
  });

  it("posts the chosen person for the open date", async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({}) });
    await mount(LEAD);
    await click(buttons("Add someone")[0]);
    await click(document.querySelector('input[value="p-nora"]')!);
    await click(buttons("Save")[0]);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/serving/assignments",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ teamId: "t1", serviceDate: OPEN, profileId: "p-nora" }),
      }),
    );
    expect(toast.success).toHaveBeenCalledWith("Nora Nolan is serving on Nov 8.");
  });

  it("patches the date when changing it, and cannot save the person already on it", async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({}) });
    await mount(LEAD);
    await click(buttons("Change")[0]);
    expect((document.querySelector('input[value="p-henry"]') as HTMLInputElement).checked).toBe(true);
    expect(buttons("Save")[0].disabled).toBe(true);
    await click(document.querySelector('input[value="p-nora"]')!);
    await click(buttons("Save")[0]);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/serving/assignments",
      expect.objectContaining({
        method: "PATCH",
        body: JSON.stringify({ signupId: "s-assigned", profileId: "p-nora" }),
      }),
    );
  });

  it("says the date is taken when someone got there first", async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 409, json: async () => ({}) });
    await mount(LEAD);
    await click(buttons("Add someone")[0]);
    await click(document.querySelector('input[value="p-henry"]')!);
    await click(buttons("Save")[0]);
    expect(toast.error).toHaveBeenCalledWith("Someone is already on that date.");
  });
});

describe("ServingSchedule for a member", () => {
  it("offers neither Add someone nor Change on other people's dates", async () => {
    await mount({ userId: "p-isaac", canAssign: false, canManage: false });
    expect(buttons("Add someone")).toHaveLength(0);
    expect(buttons("Change")).toHaveLength(0);
    expect(labelled("Remove ")).toHaveLength(0);
    expect(buttons("Sign up")).toHaveLength(1);
  });

  it("keeps Cancel for the member a leader put on a date", async () => {
    await mount({ userId: "p-henry", canAssign: false, canManage: false });
    const cancel = buttons("Cancel");
    expect(cancel).toHaveLength(1);
    expect(cancel[0].getAttribute("aria-label")).toBe("Cancel serving for Sun, Nov 15");
  });
});
