// @vitest-environment jsdom
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn() };
vi.mock("sonner", () => ({ toast }));

const { ReportDialog } = await import("./ReportDialog");
import type { ReportTarget } from "./ReportDialog";

const TARGET: ReportTarget = {
  kind: "prayer_comment",
  id: "c1",
  title: "Report comment",
  where: "Comment on a prayer request in Grace",
  writer: "Ben Hale",
  text: "Rude words",
};

let root: Root;
let host: HTMLDivElement;
const onClose = vi.fn();
const fetchMock = vi.fn();

async function mount(target: ReportTarget | null = TARGET) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(h(ReportDialog, { target, onClose })));
}

const button = (label: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === label);
const text = () => document.body.textContent ?? "";

beforeEach(() => {
  fetchMock.mockReset().mockResolvedValue({ ok: true, status: 200, json: async () => ({ id: "r1" }) });
  vi.stubGlobal("fetch", fetchMock);
  onClose.mockReset();
  toast.error.mockReset();
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe("ReportDialog", () => {
  it("names what is reported and shows a copy of it with where it was posted", async () => {
    await mount();
    expect(text()).toContain("Report comment");
    expect(text()).toContain("Comment on a prayer request in Grace");
    expect(text()).toContain("Ben Hale");
    expect(text()).toContain("Rude words");
    const note = document.querySelector<HTMLTextAreaElement>("textarea")!;
    expect(document.querySelector(`label[for="${note.id}"]`)?.textContent).toBe("Note");
    expect(note.maxLength).toBe(1000);
    expect(note.placeholder).toBe("");
  });

  it("sends the report with the note and thanks the reporter", async () => {
    await mount();
    const note = document.querySelector<HTMLTextAreaElement>("textarea")!;
    await act(async () => {
      const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
      setValue.call(note, "  Not kind ");
      note.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => button("Send report")!.click());
    expect(fetchMock).toHaveBeenCalledWith("/api/reports", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "prayer_comment", id: "c1", note: "Not kind" }),
    });
    expect(text()).toContain("Thanks. A church admin will look at this.");
    expect(button("Send report")).toBeUndefined();
    await act(async () => button("Done")!.click());
    expect(onClose).toHaveBeenCalled();
  });

  it("says why when the report can't be sent, and stays open", async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 403 });
    await mount();
    await act(async () => button("Send report")!.click());
    expect(toast.error).toHaveBeenCalledWith("Couldn't send the report. You can't report your own post or page.");
    expect(button("Send report")).toBeDefined();
  });

  it("sends nothing when cancelled", async () => {
    await mount();
    await act(async () => button("Cancel")!.click());
    expect(onClose).toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
