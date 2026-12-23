// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { siteConfig } from "@/lib/config";
import { inviteUrl } from "@/lib/groups/invites";
import { hiddenPerson } from "@/lib/people/testPeople";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const INVITE = {
  id: "44444444-4444-4444-8444-444444444444",
  group_id: "group-1",
  token: "55555555-5555-4555-8555-555555555555",
  created_by: null as string | null,
  created_at: "2026-11-01T00:00:00Z",
  expires_at: null,
  max_uses: null,
  revoked_at: null as string | null,
  requires_approval: false,
};
type StoredInvite = Omit<typeof INVITE, "expires_at" | "max_uses"> & {
  expires_at: string | null;
  max_uses: number | null;
};

const stored: { invite: StoredInvite; others: StoredInvite[]; uses: { invite_id: string }[] } = {
  invite: { ...INVITE },
  others: [],
  uses: [],
};
const updates: { payload: unknown; filters: unknown[][] }[] = [];
let updateRows: unknown[] = [{ id: INVITE.id }];
// When set, each update waits until the test releases it.
let holdUpdates = false;
const heldUpdates: (() => void)[] = [];
function chain(result: () => unknown) {
  const builder: Record<string, unknown> = {};
  for (const method of ["select", "order", "in"]) builder[method] = () => builder;
  let update: { payload: unknown; filters: unknown[][] } | null = null;
  builder.update = (payload: unknown) => {
    update = { payload, filters: [] };
    updates.push(update);
    return builder;
  };
  builder.eq = (...args: unknown[]) => (update?.filters.push(["eq", ...args]), builder);
  builder.is = (...args: unknown[]) => (update?.filters.push(["is", ...args]), builder);
  const plain = result;
  result = () => (update ? { data: updateRows, error: null } : plain());
  builder.then = (resolve: (v: unknown) => unknown) =>
    update && holdUpdates
      ? new Promise((r) => heldUpdates.push(() => r(result()))).then(resolve)
      : Promise.resolve(result()).then(resolve);
  return builder;
}
const supabase = {
  from: (table: string) =>
    chain(() =>
      table === "profiles"
        ? { data: [], error: null }
        : { data: [{ ...stored.invite }, ...stored.others.map((o) => ({ ...o }))], error: null },
    ),
  auth: { getUser: vi.fn() },
};
vi.mock("@/lib/supabase/client", () => ({ createClient: () => supabase }));
vi.mock("@/lib/people/hiddenPeopleClient", () => ({
  fetchHiddenPeople: async () => ({ data: [hiddenPerson("hana")], error: null }),
}));
vi.mock("@/lib/supabase/fetchAll", () => ({ fetchAll: async () => ({ data: stored.uses, error: null }) }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/log", () => ({ logError: vi.fn() }));
// The real component still renders; the wrapper only records what it was asked to encode.
const qrProps = vi.hoisted(() => [] as { value: string | string[]; level?: string }[]);
vi.mock("qrcode.react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("qrcode.react")>();
  const { createElement: h } = await import("react");
  return {
    ...actual,
    QRCodeSVG: (props: React.ComponentProps<typeof actual.QRCodeSVG>) => {
      qrProps.push(props);
      return h(actual.QRCodeSVG, props);
    },
  };
});

const { InviteLinksManager } = await import("./InviteLinksManager");

let root: Root;
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const buttons = (label: string) =>
  [...document.querySelectorAll("button")].filter((b) => b.textContent?.trim() === label);

async function mount() {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root.render(createElement(InviteLinksManager, { groupId: "group-1", groupName: "Tuesday Table", timeZone: "UTC" })),
  );
  await flush();
}

beforeEach(() => {
  stored.invite = { ...INVITE };
  stored.others = [];
  stored.uses = [];
  holdUpdates = false;
  heldUpdates.length = 0;
  qrProps.length = 0;
  updates.length = 0;
  updateRows = [{ id: INVITE.id }];
  toast.error.mockReset();
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("InviteLinksManager — who made a link", () => {
  it("names a hidden person", async () => {
    stored.invite = { ...INVITE, created_by: "hana" };
    await mount();
    expect(document.body.textContent).toContain("Hana Hidden");
  });
});

describe("InviteLinksManager — revoking", () => {
  it("reloads the list and keeps the dialog open when the revoke was saved but its setup links were not expired", async () => {
    await mount();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        stored.invite = { ...INVITE, revoked_at: "2026-11-30T12:00:00Z" };
        return new Response(JSON.stringify({ error: "Couldn't revoke the link." }), { status: 500 });
      }),
    );
    await act(async () => buttons("Revoke link")[0].click());
    await flush();
    const confirm = buttons("Revoke link").at(-1)!;
    await act(async () => confirm.click());
    await flush();

    expect(toast.error).toHaveBeenCalledWith("Couldn't revoke the link. Try again.");
    expect(document.body.textContent).toContain("Revoke this link?");
    expect(buttons("Copy link")).toHaveLength(0);
  });
});

describe("InviteLinksManager — QR code", () => {
  const LINK = inviteUrl(siteConfig.url, INVITE.token);
  const qrImage = () => document.querySelector('svg[role="img"]');

  it("shows a code holding the link that Copy link copies, under the group's name", async () => {
    await mount();
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    await act(async () => buttons("Copy link")[0].click());
    await flush();

    const show = buttons("Show QR code")[0];
    expect(show.getAttribute("aria-label")).toBe("Show QR code for the Tuesday Table invite link");
    expect(qrImage()).toBeNull();
    await act(async () => show.click());
    await flush();

    expect(writeText).toHaveBeenCalledWith(LINK);
    expect(qrProps.at(-1)?.value).toBe(LINK);
    expect(qrProps.at(-1)?.level).toBe("M");
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.querySelector("h2")?.textContent).toBe("Tuesday Table");
    expect(dialog.textContent).toContain(LINK);
    const image = qrImage()!;
    expect(image.getAttribute("aria-label")).toBe("QR code for the Tuesday Table invite link");
    expect(image.querySelectorAll("path").length).toBeGreaterThan(0);
  });

  it("closes with the Close button", async () => {
    await mount();
    await act(async () => buttons("Show QR code")[0].click());
    await flush();
    expect(qrImage()).not.toBeNull();

    await act(async () => buttons("Close").at(-1)!.click());
    await flush();
    expect(qrImage()).toBeNull();
  });

  it("takes the code down when its link is revoked while it is showing", async () => {
    await mount();
    await act(async () => buttons("Show QR code")[0].click());
    await flush();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ revoked_at: "2026-11-30T12:00:00Z" }), { status: 200 })),
    );
    stored.invite = { ...INVITE, revoked_at: "2026-11-30T12:00:00Z" };
    await act(async () => buttons("Revoke link")[0].click());
    await flush();
    await act(async () => buttons("Revoke link").at(-1)!.click());
    await flush();

    expect(qrImage()).toBeNull();
  });

  it("takes the code down when its link expires while it is showing", async () => {
    stored.invite = { ...INVITE, expires_at: new Date(Date.now() + 1500).toISOString() };
    await mount();
    await act(async () => buttons("Show QR code")[0].click());
    await flush();
    expect(qrImage()).not.toBeNull();

    await act(async () => { await new Promise((r) => setTimeout(r, 1700)); });

    expect(qrImage()).toBeNull();
    expect(buttons("Show QR code")).toHaveLength(0);
  });

  it.each([
    ["revoked", () => { stored.invite = { ...INVITE, revoked_at: "2026-11-30T12:00:00Z" }; }],
    ["expired", () => { stored.invite = { ...INVITE, expires_at: "2020-01-01T00:00:00Z" }; }],
    ["used-up", () => {
      stored.invite = { ...INVITE, max_uses: 1 };
      stored.uses = [{ invite_id: INVITE.id }];
    }],
  ])("offers no QR code for a %s link", async (_status, arrange) => {
    arrange();
    await mount();

    expect(document.body.textContent).toContain(LINK);
    expect(buttons("Copy link")).toHaveLength(0);
    expect(buttons("Show QR code")).toHaveLength(0);
  });
});

describe("InviteLinksManager — asking before letting people in", () => {
  const askSwitch = () => document.querySelector<HTMLElement>(`#ask-first-${INVITE.id}`)!;

  it("shows no tag on an open link and the plain QR line", async () => {
    await mount();
    expect(document.body.textContent).not.toContain("Asks before letting people in");
    expect(document.querySelector('[role="switch"]')?.getAttribute("aria-checked")).toBe("false");
    await act(async () => buttons("Show QR code")[0].click());
    await flush();
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain("Scan with a phone camera to join.");
  });

  it("tags a gated link in the list and in the QR dialog", async () => {
    stored.invite = { ...INVITE, requires_approval: true };
    await mount();
    expect(document.body.textContent).toContain("Asks before letting people in");
    await act(async () => buttons("Show QR code")[0].click());
    await flush();
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain("Scan with a phone camera to ask to join. A leader approves each request.");
    expect(dialog.textContent).toContain("Asks before letting people in");
  });

  it("turns it on for an existing live link only", async () => {
    await mount();
    await act(async () => askSwitch().click());
    await flush();
    expect(updates).toEqual([
      {
        payload: { requires_approval: true },
        filters: [["eq", "id", INVITE.id], ["eq", "group_id", "group-1"], ["is", "revoked_at", null]],
      },
    ]);
    expect(document.body.textContent).toContain("Asks before letting people in");
  });

  it("keeps a link's switch locked while its own save is in flight, whatever another link's save does", async () => {
    const OTHER = { ...INVITE, id: "66666666-6666-4666-8666-666666666666", token: "77777777-7777-4777-8777-777777777777" };
    stored.others = [OTHER];
    await mount();
    const otherSwitch = () => document.querySelector<HTMLElement>(`#ask-first-${OTHER.id}`)!;
    holdUpdates = true;
    await act(async () => askSwitch().click());
    await act(async () => otherSwitch().click());
    await flush();
    expect(askSwitch().hasAttribute("data-disabled") || askSwitch().hasAttribute("disabled")).toBe(true);

    await act(async () => heldUpdates[1]());
    await flush();
    expect(otherSwitch().hasAttribute("data-disabled") || otherSwitch().hasAttribute("disabled")).toBe(false);
    expect(askSwitch().hasAttribute("data-disabled") || askSwitch().hasAttribute("disabled")).toBe(true);

    await act(async () => heldUpdates[0]());
    await flush();
    expect(askSwitch().hasAttribute("data-disabled") || askSwitch().hasAttribute("disabled")).toBe(false);
  });

  it("says so when no row changed", async () => {
    updateRows = [];
    await mount();
    await act(async () => askSwitch().click());
    await flush();
    expect(toast.error).toHaveBeenCalledWith("Couldn't change the link. Try again.");
  });
});
