// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hiddenDirectoryRow } from "@/lib/people/hiddenPeople";
import { hiddenPerson } from "@/lib/people/testPeople";
import type { DirectoryProfile } from "@/lib/types";
import type { MemberDates } from "@/lib/directory/memberSince";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ rpc: async () => ({ data: [], error: null }) }) }));
const shown = vi.hoisted(() => ({ props: null as Record<string, unknown> | null }));
vi.mock("@/components/directory/PersonCard", () => ({
  PersonCard: (props: Record<string, unknown>) => {
    shown.props = props;
    return null;
  },
}));
const editWithoutAccount = vi.fn(async () => null);
type SinceSaved = { ok: true } | { ok: false; errors: { year?: string } | null };
const setMemberSince = vi.fn(async (): Promise<SinceSaved> => ({ ok: true }));
const rosterLabels: { id: string; name: string; color: string | null }[] = [];
vi.mock("@/components/directory/useGroupRoster", () => ({
  useGroupRoster: () => ({
    editWithoutAccount,
    setMemberSince,
    reload: async () => {},
    memberships: [],
    membershipByProfile: new Map([
      ["hana", { id: "m1", profileId: "hana", role: "member" }],
      ["ava", { id: "m2", profileId: "ava", role: "member" }],
    ]),
    teams: [],
    labels: rosterLabels,
    index: { labelsByProfile: new Map(), teamsByProfile: new Map(), roleByProfile: new Map() },
    loading: false,
    error: false,
  }),
}));

const ava = {
  id: "ava",
  first_name: "Ava",
  last_name: "Sampleton",
  preferred_name: null,
  gender: "female",
  has_login: true,
  groups: [],
} as unknown as DirectoryProfile;
const hana = hiddenDirectoryRow(hiddenPerson("hana", { has_login: false }));
const members = [ava, hana];
const group = { id: "g1", name: "Grace", color: null, role: "member", permissions: [] as string[] };
const directory = {
  members,
  profileMap: Object.fromEntries(members.map((m) => [m.id, m])),
  memberships: [group],
  familyMap: {},
  relativesOf: () => [],
  groupsByProfile: {},
  groupRosters: {},
  scope: { kind: "group", groupId: "g1" },
  currentUserId: "me",
  orgName: "Hillside",
  contactGroupId: "g1",
  basePath: "/directory",
  loading: false,
  error: false,
  reload: () => {},
  groupDates: {
    ava: { since: { year: 2015, month: 9, day: null }, origin: "set", changedBy: "hana", joined: null },
  } as Record<string, MemberDates>,
  groupDatesStatus: "ready" as "loading" | "ready" | "failed",
  reloadGroupDates: vi.fn(),
  todayDate: "2026-12-25",
};
vi.mock("@/components/directory/DirectoryContext", () => ({ useDirectory: () => directory }));

const { MembersTab } = await import("./MembersTab");
const { toast } = await import("sonner");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;

beforeEach(async () => {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root.render(createElement(MembersTab)));
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

const control = (text: string) =>
  [...host.querySelectorAll<HTMLElement>('button, [role="radio"], [role="tab"]')].find((el) => el.textContent?.startsWith(text))!;

describe("MembersTab and hidden people", () => {
  it("lists and counts someone hidden by name, with no other mark", () => {
    expect(host.textContent).toContain("Hana Hidden");
    expect(host.textContent).toContain("All (2)");
    expect(host.textContent).not.toContain("No account");
  });

  it("finds them by name in the search", async () => {
    const input = host.querySelector<HTMLInputElement>('input[type="search"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "hana");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(host.textContent).toContain("Hana Hidden");
    expect(host.textContent).not.toContain("Ava Sampleton");
  });

  it("leaves them out of Male and Female", async () => {
    expect(host.textContent).toContain("Male (0)");
    await act(async () => control("Female (1)").click());
    expect(host.textContent).toContain("Ava Sampleton");
    expect(host.textContent).not.toContain("Hana Hidden");
  });
});

describe("MembersTab and a person's dates", () => {
  it("passes the person's dates in the scope's group to their entry", async () => {
    window.scrollTo = () => {};
    const row = [...host.querySelectorAll("button")].find((el) => el.textContent?.includes("Ava Sampleton"))!;
    await act(async () => row.click());
    expect(shown.props?.dates).toBe(directory.groupDates.ava);
  });
});

describe("Edit member for someone hidden who has no account", () => {
  beforeEach(async () => {
    Object.assign(group, { role: "leader", permissions: ["members"] });
    await act(async () => root.unmount());
    root = createRoot(host);
    await act(async () => root.render(createElement(MembersTab)));
  });
  afterEach(() => {
    Object.assign(group, { role: "member", permissions: [] });
  });

  it("shows no email or phone, and saves the name alone", async () => {
    await act(async () => control("Edit members").click());
    await act(async () => host.querySelector<HTMLElement>('[aria-label="Edit Hana Hidden"]')!.click());
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    const labels = [...dialog.querySelectorAll("label")].map((l) => l.textContent);
    expect(labels.filter((l) => /name/i.test(l ?? ""))).toHaveLength(2);
    expect(labels.filter((l) => /email|phone/i.test(l ?? ""))).toEqual([]);

    const first = dialog.querySelector<HTMLInputElement>("input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(first, "Hanna");
      first.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => [...dialog.querySelectorAll("button")].find((b) => b.textContent === "Save")!.click());
    expect(editWithoutAccount).toHaveBeenCalledWith("hana", expect.objectContaining({ firstName: "Hanna" }), { nameOnly: true });
  });
});

describe("Edit member and Member since", () => {
  async function openEdit(name: string) {
    await act(async () => root.unmount());
    root = createRoot(host);
    await act(async () => root.render(createElement(MembersTab)));
    await act(async () => control("Edit members").click());
    await act(async () => host.querySelector<HTMLElement>(`[aria-label="Edit ${name}"]`)!.click());
    return document.querySelector<HTMLElement>('[role="dialog"]')!;
  }
  afterEach(() => {
    Object.assign(group, { role: "member", permissions: [] });
    rosterLabels.length = 0;
    directory.groupDates.ava.changedBy = "hana";
    directory.groupDatesStatus = "ready";
    directory.reloadGroupDates.mockClear();
    setMemberSince.mockReset();
    setMemberSince.mockResolvedValue({ ok: true });
    vi.mocked(toast.error).mockClear();
    vi.mocked(toast.success).mockClear();
  });

  it("gives a leader the field, with who set the date from the people they can see by name", async () => {
    Object.assign(group, { role: "leader", permissions: ["members"] });
    const dialog = await openEdit("Ava Sampleton");
    expect(dialog.textContent).toContain("Member since");
    expect(dialog.querySelector<HTMLInputElement>("#edit-member-since-year")?.value).toBe("2015");
    expect(dialog.textContent).toContain("Set by Hana Hidden");
  });

  it("names nobody when the leader cannot see who set it", async () => {
    Object.assign(group, { role: "leader", permissions: ["members"] });
    directory.groupDates.ava.changedBy = "someone-they-cannot-see";
    const dialog = await openEdit("Ava Sampleton");
    expect(dialog.textContent).toContain("Member since");
    expect(dialog.textContent).not.toContain("Set by");
  });

  it("saves a leader's change through the roster and reads the dates again", async () => {
    Object.assign(group, { role: "leader", permissions: ["members"] });
    const dialog = await openEdit("Ava Sampleton");
    const year = dialog.querySelector<HTMLInputElement>("#edit-member-since-year")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(year, "2014");
      year.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => [...dialog.querySelectorAll("button")].find((b) => b.textContent === "Save")!.click());
    expect(setMemberSince).toHaveBeenCalledWith("ava", { year: 2014, month: 9, day: null });
    expect(directory.reloadGroupDates).toHaveBeenCalled();
  });

  async function changeYearAndSave(dialog: HTMLElement, value: string) {
    const year = dialog.querySelector<HTMLInputElement>("#edit-member-since-year")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(year, value);
      year.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => [...dialog.querySelectorAll("button")].find((b) => b.textContent === "Save")!.click());
  }

  it("shows a date the database refuses on its field and keeps the form open", async () => {
    Object.assign(group, { role: "leader", permissions: ["members"] });
    setMemberSince.mockResolvedValue({ ok: false, errors: { year: "Enter a date that isn't in the future." } });
    const dialog = await openEdit("Ava Sampleton");
    await changeYearAndSave(dialog, "2014");
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Enter a date that isn't in the future.");
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("says a save that failed did not save, keeps the form open, and sends the date again on the next Save", async () => {
    Object.assign(group, { role: "leader", permissions: ["members"] });
    setMemberSince.mockResolvedValueOnce({ ok: false, errors: null });
    const dialog = await openEdit("Ava Sampleton");
    await changeYearAndSave(dialog, "2014");
    expect(toast.error).toHaveBeenCalledWith("Couldn't save Member since. Try again.");
    expect(toast.success).not.toHaveBeenCalled();
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(directory.reloadGroupDates).not.toHaveBeenCalled();

    await act(async () => [...dialog.querySelectorAll("button")].find((b) => b.textContent === "Save")!.click());
    expect(setMemberSince).toHaveBeenCalledTimes(2);
    expect(setMemberSince).toHaveBeenLastCalledWith("ava", { year: 2014, month: 9, day: null });
    expect(toast.success).toHaveBeenCalledWith("Member updated.");
  });

  it("shows no date fields while the dates are on their way, and asks again when they could not be read", async () => {
    Object.assign(group, { role: "leader", permissions: ["members"] });
    directory.groupDatesStatus = "loading";
    let dialog = await openEdit("Ava Sampleton");
    expect(dialog.textContent).toContain("Member since");
    expect(dialog.querySelector("#edit-member-since-year")).toBeNull();
    expect(directory.reloadGroupDates).not.toHaveBeenCalled();

    directory.groupDatesStatus = "failed";
    dialog = await openEdit("Ava Sampleton");
    expect(dialog.textContent).toContain("Couldn't load Member since.");
    expect(directory.reloadGroupDates).toHaveBeenCalled();
  });

  it("leaves the field out for a person who hides their details, and a save does not touch the date", async () => {
    Object.assign(group, { role: "leader", permissions: ["members"] });
    const dialog = await openEdit("Hana Hidden");
    expect(dialog.textContent).not.toContain("Member since");
    await act(async () => [...dialog.querySelectorAll("button")].find((b) => b.textContent === "Save")!.click());
    expect(setMemberSince).not.toHaveBeenCalled();
  });

  it("leaves the field out for a member with Manage members who does not lead the group", async () => {
    Object.assign(group, { role: "member", permissions: ["members"] });
    rosterLabels.push({ id: "l1", name: "Greeter", color: null });
    const dialog = await openEdit("Ava Sampleton");
    expect(dialog.textContent).toContain("Greeter");
    expect(dialog.textContent).not.toContain("Member since");
  });
});
