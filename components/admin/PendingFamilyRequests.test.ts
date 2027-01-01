// @vitest-environment jsdom
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WaitingFamilyRequest } from "@/lib/family/links";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ rpc }) }));

const { PendingFamilyRequests } = await import("./PendingFamilyRequests");

const name = (first: string) => ({ first_name: first, last_name: "Test", preferred_name: null, suffix: null });
const REQUESTS: WaitingFamilyRequest[] = [
  { id: "r1", created_at: "2026-10-01T12:00:00Z", asked_is: "parent", asker: name("Dan"), asked: name("Rob") },
  { id: "r2", created_at: "2026-10-02T12:00:00Z", asked_is: "child", asker: name("Eve"), asked: name("Rob") },
];

function Queue() {
  const [requests, setRequests] = useState(REQUESTS);
  return createElement(PendingFamilyRequests, {
    requests,
    onRemove: (id: string) => setRequests((rows) => rows.filter((r) => r.id !== id)),
    timeZone: "America/Chicago",
  });
}

let root: Root;
const text = () => document.body.textContent!;
async function click(label: string) {
  const found = [...document.querySelectorAll("button")].find(
    (b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === label,
  );
  if (!found) throw new Error(`No button named ${label}`);
  await act(async () => found.click());
}

beforeEach(async () => {
  rpc.mockReset();
  toast.success.mockClear();
  toast.error.mockClear();
  vi.spyOn(console, "log").mockImplementation(() => {});
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(createElement(Queue)));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("PendingFamilyRequests", () => {
  it("names both people in full, which way it goes and the date, with Accept in place of Approve", () => {
    expect(text()).toContain("Dan Test says Rob Test is their parent.");
    expect(text()).toContain("Eve Test says Rob Test is their child.");
    expect(text()).toContain("Requested Oct 1, 2026");
    expect(text()).toContain("Accept");
    expect(text()).not.toContain("Approve");
  });

  it("accepts on the row", async () => {
    rpc.mockResolvedValue({ data: true, error: null });
    await click("Accept Dan Test's request");
    expect(rpc).toHaveBeenCalledWith("family_link_accept", { _request_id: "r1" });
    expect(toast.success).toHaveBeenCalledWith("Request accepted.");
    expect(text()).not.toContain("Dan Test");
  });

  it("asks before it declines", async () => {
    rpc.mockResolvedValue({ data: true, error: null });
    await click("Decline Dan Test's request");
    expect(rpc).not.toHaveBeenCalled();
    expect(text()).toContain("Decline Dan Test's request?");
    expect(text()).toContain("Dan Test isn't told, and can't ask Rob again.");
    await click("Decline request");
    expect(rpc).toHaveBeenCalledWith("family_link_decline", { _request_id: "r1" });
    expect(toast.success).toHaveBeenCalledWith("Request declined.");
    expect(text()).not.toContain("Dan Test");
  });

  it("keeps the row when an answer fails", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "XX000" } });
    await click("Accept Dan Test's request");
    expect(toast.error).toHaveBeenCalledWith("Couldn't accept the request. Try again.");
    expect(text()).toContain("Dan Test says");
    await click("Decline Dan Test's request");
    await click("Decline request");
    expect(toast.error).toHaveBeenCalledWith("Couldn't decline the request. Try again.");
    expect(text()).toContain("Decline Dan Test's request?");
  });

  it("drops a request someone else already answered, after saying the answer didn't save", async () => {
    rpc.mockResolvedValue({ data: false, error: null });
    await click("Accept Dan Test's request");
    expect(toast.error).toHaveBeenCalledWith("Couldn't accept the request. Try again.");
    expect(text()).not.toContain("Dan Test says");
  });
});
