// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RotationStatus } from "@/lib/supperClub/labels";
import type { RotationDeleteRows } from "@/lib/supperClub/rotationDelete";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/lib/supabase/client", () => ({ createClient: vi.fn() }));
vi.mock("@/components/ui/dialog", () => {
  const part = (tag: string) =>
    function Part({ children }: { children?: ReactNode }) {
      return createElement(tag, null, children);
    };
  return {
    Dialog: ({ open, children }: { open: boolean; children?: ReactNode }) =>
      open ? createElement("div", { role: "dialog" }, children) : null,
    DialogContent: part("div"),
    DialogHeader: part("div"),
    DialogFooter: part("div"),
    DialogTitle: part("h2"),
    DialogDescription: part("p"),
  };
});

const { RotationActions } = await import("./RotationActions");

let root: Root;
const fetchMock = vi.fn();

const rows = (status: RotationStatus): RotationDeleteRows => ({
  status,
  format: "same_table_one_host",
  parties: [{ id: "p1", status: "signed_up" }],
  members: [{ party_id: "p1", profile_id: "ann" }],
  dates: [],
  tables: [],
  seats: [],
  suppers: [],
});

const show = (status: RotationStatus, viewerId = "leader") =>
  act(async () => root.render(createElement(RotationActions, { groupId: "g1", rotationId: "r1", viewerId, rows: rows(status) })));
const dialog = () => document.querySelector('[role="dialog"]');
const press = (name: string, within: ParentNode = document) =>
  act(async () => {
    [...within.querySelectorAll("button")].find((b) => b.textContent === name)!.click();
  });

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetchMock);
  const container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("Delete rotation", () => {
  it.each<[RotationStatus, string]>([
    ["draft", "Its dates go with it. Nobody is told."],
    ["open", "1 person is signed up."],
    ["published", "Everyone waiting for a table is told it's off."],
    ["ended", "1 person signed up."],
  ])("is offered for a rotation that is %s, and sends the stage confirmed", async (status, words) => {
    fetchMock.mockResolvedValue(Response.json({ sent: 1, unsent: false }));
    await show(status);
    await press("Delete rotation");
    expect(dialog()?.textContent).toContain("Delete this rotation?");
    expect(dialog()?.textContent).toContain(words);
    await press("Delete rotation", dialog()!);
    expect(fetchMock).toHaveBeenCalledWith(`/api/supper-club/rotations/r1?status=${status}`, { method: "DELETE" });
    expect(toast.success).toHaveBeenCalledWith("Rotation deleted.");
    expect(router.push).toHaveBeenCalledWith("/g/g1/supper-club");
  });

  it.each<[RotationStatus, string]>([
    ["open", "Only you are signed up. The dates and your sign-up go with it, and nobody is told. This can't be undone."],
    ["published", "Nobody else has a supper still to come or is waiting for a table, so nobody is told."],
  ])("says nobody is told when the person deleting is the only one in a rotation that is %s", async (status, words) => {
    await show(status, "ann");
    await press("Delete rotation");
    expect(dialog()?.textContent).toContain(words);
  });

  it("changes nothing on Cancel", async () => {
    await show("published");
    await press("Delete rotation");
    await press("Cancel", dialog()!);
    expect(dialog()).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps the words and the stage it opened with when the page refreshes behind it", async () => {
    fetchMock.mockResolvedValue(Response.json({ error: "The rotation has changed. Refresh and try again." }, { status: 409 }));
    await show("open");
    await press("Delete rotation");
    await show("published");
    expect(dialog()?.textContent).toContain("the people signed up are told it's off");
    await press("Delete rotation", dialog()!);
    expect(fetchMock).toHaveBeenCalledWith("/api/supper-club/rotations/r1?status=open", { method: "DELETE" });
    expect(toast.error).toHaveBeenCalledWith("The rotation has changed. Refresh and try again.");
    expect(dialog()).toBeNull();
    expect(router.refresh).toHaveBeenCalled();
    expect(router.push).not.toHaveBeenCalled();
  });

  it("warns when someone wasn't told", async () => {
    fetchMock.mockResolvedValue(Response.json({ sent: 0, unsent: true }));
    await show("open");
    await press("Delete rotation");
    await press("Delete rotation", dialog()!);
    expect(toast.warning).toHaveBeenCalledWith("Rotation deleted. Nobody was told. Let the people signed up know it's off.");
    expect(router.push).toHaveBeenCalledWith("/g/g1/supper-club");
  });

  // Reading the page again shows a rotation an earlier delete took; offline, it would lose the page.
  it.each<[string, number, () => Promise<Response>]>([
    ["it is refused", 1, async () => Response.json({ error: "Not found" }, { status: 404 })],
    ["the answer times out", 1, async () => new Response("", { status: 504 })],
    ["the sign-in page answers instead", 1, async () => new Response("<html></html>", { status: 200 })],
    ["the network drops", 0, async () => Promise.reject(new Error("offline"))],
  ])("says so and stays open when %s, and reads the page again only when answered", async (_name, refreshes, respond) => {
    fetchMock.mockImplementation(respond);
    await show("published");
    await press("Delete rotation");
    await press("Delete rotation", dialog()!);
    expect(toast.error).toHaveBeenCalledWith("Couldn't delete the rotation. Try again.");
    expect(dialog()).not.toBeNull();
    expect(router.refresh).toHaveBeenCalledTimes(refreshes);
    expect(router.push).not.toHaveBeenCalled();
  });
});
