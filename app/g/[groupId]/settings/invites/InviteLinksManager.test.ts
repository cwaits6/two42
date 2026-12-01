// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const INVITE = {
  id: "44444444-4444-4444-8444-444444444444",
  group_id: "group-1",
  token: "55555555-5555-4555-8555-555555555555",
  created_by: null,
  created_at: "2026-11-01T00:00:00Z",
  expires_at: null,
  max_uses: null,
  revoked_at: null as string | null,
};

const stored = { invite: { ...INVITE } };
function chain(result: () => unknown) {
  const builder: Record<string, unknown> = {};
  for (const method of ["select", "eq", "order", "in"]) builder[method] = () => builder;
  builder.then = (resolve: (v: unknown) => unknown) => Promise.resolve(result()).then(resolve);
  return builder;
}
const supabase = {
  from: () => chain(() => ({ data: [{ ...stored.invite }], error: null })),
  auth: { getUser: vi.fn() },
};
vi.mock("@/lib/supabase/client", () => ({ createClient: () => supabase }));
vi.mock("@/lib/supabase/fetchAll", () => ({ fetchAll: async () => ({ data: [], error: null }) }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/log", () => ({ logError: vi.fn() }));

const { InviteLinksManager } = await import("./InviteLinksManager");

let root: Root;
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const buttons = (label: string) =>
  [...document.querySelectorAll("button")].filter((b) => b.textContent?.trim() === label);

beforeEach(async () => {
  stored.invite = { ...INVITE };
  toast.error.mockReset();
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root.render(createElement(InviteLinksManager, { groupId: "group-1", groupName: "Tuesday Table", timeZone: "UTC" })),
  );
  await flush();
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("InviteLinksManager — revoking", () => {
  it("reloads the list and keeps the dialog open when the revoke was saved but its setup links were not expired", async () => {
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
