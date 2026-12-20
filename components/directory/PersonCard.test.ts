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

  it("offers no menu on the viewer's own entry, in the profile preview, or for a person without an account", async () => {
    await render("me");
    expect(moreActions()).toBeNull();
    await render();
    expect(moreActions()).toBeNull();
    await render("someone-else", { has_login: false });
    expect(moreActions()).toBeNull();
  });

  it("shows a blocked person's notice with Unblock, and leaves Block out of the menu", async () => {
    blockedIds = ["me"];
    await render("someone-else");
    expect(host.textContent).toContain("You blocked Sam. Their posts are hidden from you.");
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
