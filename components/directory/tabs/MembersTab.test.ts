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
vi.mock("@/components/directory/PersonCard", () => ({ PersonCard: () => null }));
const editWithoutAccount = vi.fn(async () => null);
const setMemberSince = vi.fn(async () => ({ ok: true }));
const rosterLabels: { id: string; name: string; color: string | null }[] = [];
vi.mock("@/components/directory/useGroupRoster", () => ({
  useGroupRoster: () => ({
    editWithoutAccount,
    setMemberSince,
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
  reloadGroupDates: vi.fn(),
  todayDate: "2026-12-25",
};
vi.mock("@/components/directory/DirectoryContext", () => ({ useDirectory: () => directory }));

const { MembersTab } = await import("./MembersTab");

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
    setMemberSince.mockClear();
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
