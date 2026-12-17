// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import type { ScheduleEntry } from "./ServingSchedule";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
const setGroupMembership = vi.fn();
vi.mock("@/lib/groups/memberGroups", () => ({ setGroupMembership }));

const { ServingSchedule, ownCancelCopy, ownDateAction } = await import("./ServingSchedule");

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

const ISAAC = { id: "p-isaac", name: "Isaac Seedly", hasLogin: true, firstName: "Isaac", nameKeys: ["isaac seedly"] };

const TEAM = [
  {
    id: "p-henry",
    name: "Henry Mockingham",
    hasLogin: true,
    firstName: "Henry",
    nameKeys: ["henry mockingham"],
    spouse: { id: "p-chloe", firstName: "Chloe", coupleName: "Henry & Chloe Mockingham" },
  },
  { id: "p-nora", name: "Nora Nolan", hasLogin: false, firstName: "Nora", nameKeys: ["nora nolan"] },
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

async function mount(viewer: {
  userId: string;
  canAssign: boolean;
  canManage: boolean;
  canAddNew?: boolean;
  entries?: Record<string, ScheduleEntry>;
  spouse?: { id: string; name: string };
}) {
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
        entries: viewer.entries ?? ENTRIES,
        userId: viewer.userId,
        spouse: viewer.spouse ?? null,
        extraWeeks: 0,
        canSignUp: true,
        canManage: viewer.canManage,
        canAssign: viewer.canAssign,
        teamMembers: viewer.canAssign ? TEAM : undefined,
        groupMembers: viewer.canAssign ? [ISAAC] : undefined,
        canAddNew: viewer.canAddNew,
        groupId: "g1",
        groupName: "Young Families",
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
        body: JSON.stringify({ teamId: "t1", serviceDate: OPEN, profileIds: ["p-nora"] }),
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
        body: JSON.stringify({ signupId: "s-assigned", profileIds: ["p-nora"] }),
      }),
    );
  });

  it("posts a couple as one date and names them together", async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({}) });
    await mount(LEAD);
    await click(buttons("Add someone")[0]);
    await click(document.querySelector('input[value="p-henry"]')!);
    await click(buttons("Save")[0]);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/serving/assignments",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ teamId: "t1", serviceDate: OPEN, profileIds: ["p-henry", "p-chloe"] }),
      }),
    );
    expect(toast.success).toHaveBeenCalledWith("Henry & Chloe Mockingham are serving on Nov 8.");
  });

  it("adds someone in the group to the team first, then puts them on the date", async () => {
    setGroupMembership.mockResolvedValue(null);
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({}) });
    await mount(LEAD);
    await click(buttons("Add someone")[0]);
    await click(buttons("Choose from Young Families")[0]);
    await click(document.querySelector('input[value="p-isaac"]')!);
    await click(buttons("Save")[0]);
    expect(setGroupMembership).toHaveBeenCalledWith(
      { id: "p-isaac", name: "Isaac Seedly" },
      { id: "t1", name: "Greeters" },
      true,
    );
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/serving/assignments",
      expect.objectContaining({ body: JSON.stringify({ teamId: "t1", serviceDate: OPEN, profileIds: ["p-isaac"] }) }),
    );
    expect(toast.success).toHaveBeenCalledWith("Isaac Seedly is serving on Nov 8.");
  });

  it("keeps the dialog open when the person could not be added to the team", async () => {
    setGroupMembership.mockResolvedValue("Couldn't add Isaac Seedly to Greeters. Try again.");
    await mount(LEAD);
    await click(buttons("Add someone")[0]);
    await click(buttons("Choose from Young Families")[0]);
    await click(document.querySelector('input[value="p-isaac"]')!);
    await click(buttons("Save")[0]);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith("Couldn't add Isaac Seedly to Greeters. Try again.");
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  });

  it("closes and says so when they joined the team but the date was taken", async () => {
    setGroupMembership.mockResolvedValue(null);
    fetchMock.mockResolvedValue({ ok: false, status: 409, json: async () => ({}) });
    await mount(LEAD);
    await click(buttons("Add someone")[0]);
    await click(buttons("Choose from Young Families")[0]);
    await click(document.querySelector('input[value="p-isaac"]')!);
    await click(buttons("Save")[0]);
    expect(toast.error).toHaveBeenCalledWith(
      "Added Isaac Seedly to Greeters, but the date wasn't saved: Someone is already on that date.",
    );
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("says the date is taken when someone got there first", async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 409, json: async () => ({}) });
    await mount(LEAD);
    await click(buttons("Add someone")[0]);
    await click(document.querySelector('input[value="p-nora"]')!);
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

describe("ServingSchedule on a date a former spouse is still on", () => {
  // Chloe and Henry took the date together; Chloe now has a spouse, Nora, on the team.
  const shared: ScheduleEntry = {
    id: "s-shared",
    date: SELF,
    createdBy: "p-chloe",
    attendeeIds: ["p-chloe", "p-henry"],
    label: "Chloe & Henry Mockingham",
    ownLabel: "You & Henry",
    stays: ["Henry Mockingham"],
  };
  const CHLOE = { userId: "p-chloe", canAssign: false, canManage: false, spouse: { id: "p-nora", name: "Nora" } };

  it("offers Cancel, never the Change choices", async () => {
    await mount({ ...CHLOE, entries: { [SELF]: shared } });
    expect(buttons("Change")).toHaveLength(0);
    expect(buttons("Cancel")[0].getAttribute("aria-label")).toBe("Cancel serving for Sun, Nov 22");
  });

  it("says who stays before it cancels, sends the cancel, and says the member is off the date", async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ success: true, stays: ["Henry Mockingham"] }) });
    await mount({ ...CHLOE, entries: { [SELF]: shared } });
    await click(buttons("Cancel")[0]);
    expect(document.body.textContent).toContain("Henry Mockingham stays on this date.");
    expect(document.body.textContent).not.toContain("That date will open back up for someone else.");
    await click(buttons("Cancel serving")[0]);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/serving/signups");
    expect(init.method).toBe("DELETE");
    expect(JSON.parse(init.body)).toEqual({ signupId: "s-shared" });
    expect(toast.success).toHaveBeenCalledWith("You're off this date.");
  });

  it("does not show the date as the member's own once they are off it", async () => {
    await mount({ ...CHLOE, entries: { [SELF]: { ...shared, attendeeIds: ["p-henry"], label: "Henry Mockingham" } } });
    expect(buttons("Cancel")).toHaveLength(0);
    expect(buttons("Change")).toHaveLength(0);
    expect(document.body.textContent).toContain("Henry Mockingham");
  });

  it("still lets a team lead remove that date", async () => {
    await mount({ ...CHLOE, canManage: true, entries: { [SELF]: { ...shared, attendeeIds: ["p-henry"], label: "Henry Mockingham" } } });
    expect(labelled("Remove Henry Mockingham")).toHaveLength(1);
  });
});

describe("ownDateAction", () => {
  const on = (attendeeIds: string[], createdBy: string, stays: string[] = []): ScheduleEntry => ({
    id: "s",
    date: SELF,
    createdBy,
    attendeeIds,
    label: "",
    ownLabel: "",
    stays,
  });

  it("offers Change with a spouse on the team and Cancel without", () => {
    expect(ownDateAction(on(["me"], "me"), "me", true)).toBe("change");
    expect(ownDateAction(on(["me"], "me"), "me", false)).toBe("cancel");
    expect(ownDateAction(on(["sp"], "me"), "me", true)).toBe("change");
  });

  it("offers only Cancel while someone else stays on the date", () => {
    expect(ownDateAction(on(["me", "ex"], "me", ["Lena Reyes"]), "me", true)).toBe("cancel");
    expect(ownDateAction(on(["me", "ex"], "ex", ["Lena Reyes"]), "me", false)).toBe("cancel");
  });

  it("offers nothing on a date the viewer only signed up for once someone else stays on it", () => {
    expect(ownDateAction(on(["ex"], "me", ["Lena Reyes"]), "me", true)).toBeNull();
  });

  it("offers nothing on someone else's date", () => {
    expect(ownDateAction(on(["u9"], "u9", ["Ava Sampleton"]), "me", false)).toBeNull();
  });

  it("words the confirm by whether anyone stays", () => {
    expect(ownCancelCopy(on(["me", "ex"], "me", ["Lena Reyes"]))).toEqual({
      description: "Lena Reyes stays on this date.",
      done: "You're off this date.",
    });
    expect(ownCancelCopy(on(["me"], "me"))).toEqual({
      description: "That date will open back up for someone else.",
      done: "Serving cancelled.",
    });
  });
});

describe("ServingSchedule Add someone new", () => {
  const LEADER = { userId: "p-zoe", canAssign: true, canManage: true, canAddNew: true };

  async function fillAndSave() {
    await click(buttons("Add someone")[0]);
    await click(buttons("Add someone new")[0]);
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    for (const [id, value] of [["assign-new-firstName", "Ruth"], ["assign-new-lastName", "Rowe"]]) {
      const el = document.getElementById(id) as HTMLInputElement;
      await act(async () => {
        setter.call(el, value);
        el.dispatchEvent(new Event("input", { bubbles: true }));
      });
    }
    await click(buttons("Save")[0]);
  }

  beforeEach(() => {
    setGroupMembership.mockReset().mockResolvedValue(null);
    vi.mocked(toast.warning).mockClear();
  });

  it("is not offered to a team lead without Manage members", async () => {
    await mount({ ...LEADER, canAddNew: false });
    await click(buttons("Add someone")[0]);
    expect(buttons("Add someone new")).toHaveLength(0);
  });

  it("adds them, puts them on the team and the date, and says so", async () => {
    fetchMock
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ id: "p-ruth" }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({}) });
    await mount(LEADER);
    await fillAndSave();
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([
      "/api/groups/g1/members/without-account",
      "/api/serving/assignments",
    ]);
    expect(setGroupMembership).toHaveBeenCalledWith(
      { id: "p-ruth", name: "Ruth Rowe" },
      { id: "t1", name: "Greeters" },
      true,
    );
    expect(toast.success).toHaveBeenCalledWith("Ruth Rowe is serving on Nov 8.");
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("closes and names the date step when the date was taken", async () => {
    fetchMock
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ id: "p-ruth" }) })
      .mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({}) });
    await mount(LEADER);
    await fillAndSave();
    expect(toast.error).toHaveBeenCalledWith(
      "Added Ruth Rowe to Greeters, but the date wasn't saved: Someone is already on that date.",
    );
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("keeps the form open with the message when the add is refused", async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 403, json: async () => ({ error: "Forbidden" }) });
    await mount(LEADER);
    await fillAndSave();
    expect(setGroupMembership).not.toHaveBeenCalled();
    expect(document.getElementById("assign-new-firstName")).not.toBeNull();
    expect(document.body.textContent).toContain("Forbidden");
  });
});
