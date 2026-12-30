// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let messagesOn = false;
vi.mock("@/components/layout/SidebarContext", () => ({ useMessagesOn: () => messagesOn }));
const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
let blockedIds: string[] = [];
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  if (url === "/api/messages/blocks" && !init) {
    return { ok: true, status: 200, json: async () => ({ blocked: blockedIds.map((profileId) => ({ profileId })) }) };
  }
  return { ok: true, status: 200, json: async () => ({ ok: true }) };
});

const { PersonCard } = await import("./PersonCard");
import type { DirectoryProfile } from "@/lib/types";
import type { MemberDates } from "@/lib/directory/memberSince";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  blockedIds = [];
  fetchMock.mockClear();
  refresh.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await act(async () => root.unmount());
  document.body.innerHTML = "";
});

const profile = {
  id: "me",
  first_name: "Sam",
  last_name: "Mockingham",
  preferred_name: null,
  avatar_url: null,
  relationship: "primary",
  family_id: null,
  groups: [],
} as unknown as DirectoryProfile;

async function render(viewerId?: string, overrides: Partial<DirectoryProfile> = {}) {
  await act(async () => {
    root.render(createElement(PersonCard, { profile: { ...profile, ...overrides }, family: null, viewerId }));
  });
}

const messageLink = () => [...host.querySelectorAll("a")].find((a) => a.textContent === "Message");

const editLink = () =>
  [...host.querySelectorAll("a")].find((a) => a.textContent === "Edit my details");

describe("PersonCard", () => {
  it("offers Edit my details on the viewer's own entry, opening the profile", async () => {
    await render("me");
    expect(editLink()?.getAttribute("href")).toBe("/profile");
  });

  it("does not offer it on someone else's entry", async () => {
    await render("someone-else");
    expect(editLink()).toBeUndefined();
  });

  it("does not offer it where no viewer is passed, as in the profile preview", async () => {
    await render();
    expect(editLink()).toBeUndefined();
  });

  it("opens the person's photo from a button named for them", async () => {
    await render(undefined, { avatar_url: "https://signed/avatar.jpg?token=t" });
    const button = host.querySelector<HTMLButtonElement>('button[aria-label="View photo of Sam Mockingham"]');
    expect(button).not.toBeNull();
    await act(async () => button!.click());
    expect(document.querySelector('[role="dialog"] img')?.getAttribute("src")).toBe("https://signed/avatar.jpg?token=t");
  });

  it("offers no photo button for a person with initials only", async () => {
    await render();
    expect(host.querySelector('button[aria-label^="View photo"]')).toBeNull();
    expect(host.textContent).toContain("SM");
  });
});

describe("PersonCard relationship", () => {
  const badge = () => host.querySelector('[data-slot="badge"]')?.textContent;

  it.each([
    ["male", "Son"],
    ["female", "Daughter"],
    [null, "Child"],
  ] as const)("labels a child whose gender is %s as %s", async (gender, label) => {
    await render("someone-else", { relationship: "child", gender });
    expect(badge()).toBe(label);
  });

  it("keeps every other relationship's label for a person with a gender", async () => {
    await render("someone-else", { relationship: "spouse", gender: "female" });
    expect(badge()).toBe("Spouse");
    expect(host.textContent).not.toMatch(/Son|Daughter/);
  });
});

describe("PersonCard's family", () => {
  const relative = (id: string, first: string, label: string) => ({
    id,
    first_name: first,
    last_name: "Sample",
    preferred_name: null,
    suffix: null,
    label,
  });
  const relatives = [relative("p1", "Ann", "Parent"), relative("p2", "Bob", "Son")];
  const opened = vi.fn();
  const renderWith = (props: Partial<Parameters<typeof PersonCard>[0]>, overrides: Partial<DirectoryProfile> = {}) =>
    act(async () => {
      root.render(
        createElement(PersonCard, {
          profile: { ...profile, phone_mobile: "5555550100", ...overrides },
          family: null,
          viewerId: "other",
          relativeOpener: (id) => (id === "p1" ? () => opened(id) : undefined),
          ...props,
        }),
      );
    });
  const section = () => host.querySelector('section[aria-label="Family"]');

  it("lists each one with its label, after the contact lines and before the buttons", async () => {
    await renderWith({ relatives });
    expect([...section()!.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["Ann SampleParent", "Bob SampleSon"]);
    const text = host.textContent!;
    expect(text.indexOf("mobile")).toBeLessThan(text.indexOf("Family"));
    expect(text.indexOf("Bob Sample")).toBeLessThan(text.indexOf("Save to my phone contacts"));
  });

  it("opens the person a name belongs to, and shows a name with no entry as plain text", async () => {
    await renderWith({ relatives });
    const names = [...section()!.querySelectorAll("button")];
    expect(names.map((b) => b.textContent)).toEqual(["Ann Sample"]);
    await act(async () => names[0].click());
    expect(opened).toHaveBeenCalledWith("p1");
  });

  it("shows no section, heading or count when there is nobody to name", async () => {
    await renderWith({ relatives: [] });
    expect(section()).toBeNull();
    expect(host.textContent).not.toContain("Family");
  });

  it("shows it on a name-and-photo entry too, for the few the server sends it to", async () => {
    await renderWith({ relatives }, { hidden: true });
    expect(section()?.textContent).toContain("Ann Sample");
  });
});

describe("PersonCard's dates", () => {
  const since = { year: 2015, month: 9, day: 12 };
  async function renderWith(dates: MemberDates | undefined, overrides: Partial<DirectoryProfile> = {}) {
    await act(async () => {
      root.render(createElement(PersonCard, { profile: { ...profile, ...overrides }, family: null, viewerId: "other", dates }));
    });
  }

  it("shows Member since as a month and a year, also when a day is saved", async () => {
    await renderWith({ since, origin: null, changedBy: null, joined: null });
    expect(host.textContent).toContain("Member since Sep 2015");
    expect(host.textContent).not.toContain("12");
    expect(host.textContent).not.toContain("Joined two42");
  });

  it("shows Joined two42 when the dates carry it, as they do for a leader", async () => {
    await renderWith({ since, origin: "set", changedBy: "lead", joined: { year: 2026, month: 10 } });
    expect(host.textContent).toContain("Member since Sep 2015");
    expect(host.textContent).toContain("Joined two42 Oct 2026");
  });

  it("shows Joined two42 alone for a person with no Member since", async () => {
    await renderWith({ since: null, origin: "cleared", changedBy: "lead", joined: { year: 2026, month: 10 } });
    expect(host.textContent).not.toContain("Member since");
    expect(host.textContent).toContain("Joined two42 Oct 2026");
  });

  it("shows neither where no dates are passed, as outside one group and in the profile preview", async () => {
    await renderWith(undefined);
    expect(host.textContent).not.toContain("Member since");
    expect(host.textContent).not.toContain("Joined two42");
  });

  it("shows neither for a person who hides their details, whatever is passed", async () => {
    await renderWith({ since, origin: "set", changedBy: "lead", joined: { year: 2026, month: 10 } }, { hidden: true });
    expect(host.textContent).not.toContain("Member since");
    expect(host.textContent).not.toContain("Joined two42");
  });
});

describe("PersonCard for someone hidden from the directory", () => {
  // More than the database releases, so what the card leaves out is its own doing.
  const hana: Partial<DirectoryProfile> = {
    hidden: true,
    id: "hana",
    first_name: "Hana",
    preferred_name: "Han",
    has_login: true,
    relationship: "child",
    gender: "male",
    avatar_url: "https://signed/hana.jpg",
    phone_mobile: "5550100",
    email: "hana@example.test",
    occupation: "Teacher",
    birth_month: 4,
    birth_day: 2,
  };

  it("shows the name, the photo and the menu, and nothing else", async () => {
    messagesOn = true;
    await render("someone-else", hana);
    expect(host.querySelector("h2")?.textContent).toBe("Han Mockingham");
    expect(host.querySelector('button[aria-label="View photo of Han Mockingham"]')).not.toBeNull();
    expect(host.querySelector('button[aria-label^="More"]')).not.toBeNull();
    expect(host.querySelectorAll("a")).toHaveLength(0);
    expect(host.textContent).not.toMatch(/555|example\.test|Teacher|April|Hana|No account|Save|Download/);
    expect(host.textContent).not.toMatch(/Son|Daughter|Child|Primary/);
  });

  it("keeps Edit my details on their own page, with no Report or Block", async () => {
    await render("hana", hana);
    expect(editLink()?.getAttribute("href")).toBe("/profile");
    expect(host.querySelector('button[aria-label^="More"]')).toBeNull();
  });
});

describe("PersonCard Message", () => {
  beforeEach(() => {
    messagesOn = true;
  });

  it("links to the person's conversation, by id only", async () => {
    await render("someone-else");
    expect(messageLink()?.getAttribute("href")).toBe("/messages?with=me");
  });

  it("is absent while the church has Messages off", async () => {
    messagesOn = false;
    await render("someone-else");
    expect(messageLink()).toBeUndefined();
  });

  it("is absent on the viewer's own entry and in the profile preview", async () => {
    await render("me");
    expect(messageLink()).toBeUndefined();
    await render();
    expect(messageLink()).toBeUndefined();
  });

  it("is absent for a person without an account, and for a pending person", async () => {
    await render("someone-else", { has_login: false });
    expect(messageLink()).toBeUndefined();
    await render("someone-else", { role: "pending" });
    expect(messageLink()).toBeUndefined();
  });
});

describe("PersonCard Report and Block", () => {
  const moreActions = () => host.querySelector<HTMLButtonElement>('button[aria-label="More actions"]');
  const menuItems = () => [...document.querySelectorAll('[role="menuitem"]')].map((el) => el.textContent);
  const openMenu = async () => {
    await act(async () => moreActions()!.click());
  };

  it("offers Report profile and Block on someone else's entry, with Messages off", async () => {
    messagesOn = false;
    await render("someone-else");
    await openMenu();
    expect(menuItems()).toEqual(["Report profile", "Block Sam"]);
  });

  it("offers no menu on the viewer's own entry or in the profile preview", async () => {
    await render("me");
    expect(moreActions()).toBeNull();
    await render();
    expect(moreActions()).toBeNull();
  });

  it("offers only Report profile for a person without an account", async () => {
    await render("someone-else", { has_login: false });
    await openMenu();
    expect(menuItems()).toEqual(["Report profile"]);
  });

  it("shows a blocked person's notice with Unblock, and leaves Block out of the menu", async () => {
    blockedIds = ["me"];
    await render("someone-else");
    expect(host.textContent).toContain(
      "You blocked Sam. Their posts are hidden from you, except anonymous ones and posts in groups where you lead or moderate.",
    );
    await openMenu();
    expect(menuItems()).toEqual(["Report profile"]);
  });

  it("unblocks from the notice and refreshes the page", async () => {
    blockedIds = ["me"];
    await render("someone-else");
    const unblock = [...host.querySelectorAll("button")].find((b) => b.textContent === "Unblock")!;
    await act(async () => unblock.click());
    expect(fetchMock).toHaveBeenCalledWith("/api/messages/blocks/me", { method: "DELETE" });
    expect(refresh).toHaveBeenCalled();
    expect(host.textContent).not.toContain("You blocked Sam.");
  });

  it("asks before blocking, then blocks and shows the notice", async () => {
    messagesOn = true;
    await render("someone-else");
    await openMenu();
    const block = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((el) => el.textContent === "Block Sam")!;
    await act(async () => block.click());
    expect(document.body.textContent).toContain("Block Sam?");
    expect(document.body.textContent).toContain("In Messages, neither of you can start a direct message");
    const confirm = [...document.querySelectorAll("button")].find((b) => b.textContent === "Block")!;
    await act(async () => confirm.click());
    expect(fetchMock).toHaveBeenCalledWith("/api/messages/blocks", expect.objectContaining({ method: "POST", body: JSON.stringify({ profileId: "me" }) }));
    expect(refresh).toHaveBeenCalled();
    expect(host.textContent).toContain("You blocked Sam.");
  });
});

describe("PersonCard block state", () => {
  const menuItems = () => [...document.querySelectorAll('[role="menuitem"]')].map((el) => el.textContent);
  const openMenu = async () => {
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="More actions"]')!.click());
  };
  const button = (label: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === label);

  it("says when the block state couldn't be read, and reads it again on Try again", async () => {
    fetchMock.mockImplementationOnce(async () => ({ ok: false, status: 500, json: async () => ({ ok: false }) }));
    await render("someone-else");
    expect(host.textContent).toContain("Couldn’t check whether you blocked Sam.");
    await openMenu();
    expect(menuItems()).toEqual(["Report profile"]);
    await act(async () => button("Try again")!.click());
    expect(host.textContent).not.toContain("Couldn’t check");
    expect(menuItems()).toEqual(["Report profile", "Block Sam"]);
  });

  it("keeps another profile's read when a change to the first finishes after switching", async () => {
    blockedIds = ["me"];
    let finishUnblock: (value: unknown) => void = () => {};
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (init?.method === "DELETE") return new Promise((resolve) => (finishUnblock = resolve)) as never;
      if (url === "/api/messages/blocks" && !init) {
        return { ok: true, status: 200, json: async () => ({ blocked: blockedIds.map((profileId) => ({ profileId })) }) };
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    });
    await render("someone-else");
    act(() => button("Unblock")!.click());
    await render("someone-else", { id: "ava", first_name: "Ava" });
    await act(async () => finishUnblock({ ok: true, status: 200, json: async () => ({ ok: true }) }));
    expect(host.textContent).not.toContain("You blocked");
    await openMenu();
    expect(menuItems()).toEqual(["Report profile", "Block Ava"]);
  });
});
