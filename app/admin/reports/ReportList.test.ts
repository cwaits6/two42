// @vitest-environment jsdom
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OpenReport } from "@/lib/messages/reports";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
const toast = { success: vi.fn(), error: vi.fn() };
vi.mock("sonner", () => ({ toast }));

const { ReportList } = await import("./ReportList");

const ana = { first_name: "Ana", last_name: "Okafor", preferred_name: null, suffix: null };
const ben = { first_name: "Ben", last_name: "Hale", preferred_name: null, suffix: null };
const REPORTS: OpenReport[] = [
  { id: "r1", reported_text: "Reported words", note: "Not kind", created_at: "2026-12-17T15:00:00Z", reporter: ana, sender: ben },
  { id: "r2", reported_text: "Other words", note: null, created_at: "2026-12-16T15:00:00Z", reporter: null, sender: null },
];

let root: Root;
let host: HTMLDivElement;

async function mount(reports: OpenReport[]) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root.render(h(ReportList, { reports, timeZone: "America/New_York" }));
  });
}

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset().mockResolvedValue({ ok: true, status: 200 });
  vi.stubGlobal("fetch", fetchMock);
  refresh.mockReset();
  toast.success.mockReset();
  toast.error.mockReset();
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const texts = () => [...host.querySelectorAll("[data-testid=reported-text]")].map((el) => el.textContent);
const dismissButtons = () => [...host.querySelectorAll("button")].filter((b) => b.textContent === "Dismiss");

describe("ReportList", () => {
  it("shows each reported copy with who sent it, who reported it, and the note", async () => {
    await mount(REPORTS);
    expect(texts()).toEqual(["Reported words", "Other words"]);
    expect(host.textContent).toContain("From Ben Hale");
    expect(host.textContent).toContain("Reported by Ana Okafor on Dec 17, 2026, 10:00 AM");
    expect(host.textContent).toContain("Not kind");
    expect(host.textContent).toContain("From someone no longer in Messages");
    expect(host.textContent).toContain("Reported by a deleted account");
  });

  it("says so when there are no open reports", async () => {
    await mount([]);
    expect(host.textContent).toContain("No open reports.");
  });

  it("dismisses a report and takes it off the list", async () => {
    await mount(REPORTS);
    await act(async () => dismissButtons()[0].click());
    expect(fetchMock).toHaveBeenCalledWith("/api/admin/reports/r1/dismiss", { method: "POST" });
    expect(texts()).toEqual(["Other words"]);
    expect(refresh).toHaveBeenCalled();
  });

  it("keeps the report and says why when the dismiss fails", async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 500 });
    await mount(REPORTS);
    await act(async () => dismissButtons()[0].click());
    expect(texts()).toEqual(["Reported words", "Other words"]);
    expect(toast.error).toHaveBeenCalledWith("Couldn't dismiss the report. Try again.");
  });
});
