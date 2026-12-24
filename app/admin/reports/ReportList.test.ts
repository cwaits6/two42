// @vitest-environment jsdom
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OpenReport, RemovedReport } from "@/lib/messages/reports";
import type { DeletedContentReport, OpenContentReport } from "@/lib/reports/contentReports";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn() };
vi.mock("sonner", () => ({ toast }));

const { ReportList } = await import("./ReportList");

const ana = { first_name: "Ana", last_name: "Okafor", preferred_name: null, suffix: null };
const ben = { first_name: "Ben", last_name: "Hale", preferred_name: null, suffix: null };
const REPORTS: OpenReport[] = [
  {
    id: "r1",
    reported_text: "Reported words",
    photo_count: 0,
    note: "Not kind",
    created_at: "2026-12-17T15:00:00Z",
    message_deleted: false,
    reporter: ana,
    sender: ben,
    earlier: [],
  },
  { id: "r2", reported_text: "Other words", photo_count: 0, note: null, created_at: "2026-12-16T15:00:00Z", message_deleted: false, reporter: null, sender: null, earlier: [] },
];
const WITH_MORE: OpenReport = {
  id: "r3",
  reported_text: null,
  photo_count: 2,
  note: null,
  created_at: "2026-12-17T16:00:00Z",
  message_deleted: false,
  reporter: ana,
  sender: ben,
  earlier: [
    { position: 1, body: "First words", has_photo: false, sender: ana },
    { position: 2, body: null, has_photo: true, sender: ben },
    { position: 3, body: "Words with a photo", has_photo: true, sender: null },
  ],
};
const REMOVED: RemovedReport[] = [
  { id: "x1", reported_text: "Taken down", photo_count: 0, resolved_at: "2026-12-18T15:00:00Z", sender: ben, resolver: ana },
  { id: "x2", reported_text: null, photo_count: 1, resolved_at: "2026-12-17T15:00:00Z", sender: null, resolver: null },
];

let root: Root;
let host: HTMLDivElement;

async function mount(
  reports: OpenReport[],
  removed: RemovedReport[] = [],
  photos: Record<string, string[]> = {},
  extra: { content?: OpenContentReport[]; deletedContent?: DeletedContentReport[]; contentPhotos?: Record<string, string> } = {},
) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root.render(h(ReportList, { reports, removed, photos, timeZone: "America/New_York", ...extra }));
  });
}

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset().mockResolvedValue({ ok: true, status: 200 });
  vi.stubGlobal("fetch", fetchMock);
  refresh.mockReset();
  toast.success.mockReset();
  toast.error.mockReset();
  toast.info.mockReset();
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

const texts = () => [...host.querySelectorAll("[data-testid=reported-text]")].map((el) => el.textContent);
const buttons = (label: string) => [...document.querySelectorAll("button")].filter((b) => b.textContent === label);
const dismissButtons = () => buttons("Dismiss");
// The first is the report's own button; the confirmation's is added after it.
const deleteButtons = () => buttons("Delete message");
const flush = () => act(async () => {});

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

  it("shows the earlier messages above the reported one, oldest first, with who sent each", async () => {
    await mount([WITH_MORE]);
    const earlier = [...host.querySelectorAll("[data-testid=earlier-message]")].map((el) => el.textContent);
    expect(earlier).toEqual([
      "Ana OkaforFirst words",
      "Ben HalePhoto, not sent with the report",
      "someone no longer in MessagesWords with a photoPhoto, not sent with the report",
    ]);
    const text = host.textContent ?? "";
    expect(text.indexOf("Earlier messages")).toBeLessThan(text.indexOf("Reported message"));
  });

  it("shows a reported photo with no words, and says when one isn't available", async () => {
    await mount([WITH_MORE], [], { r3: ["https://storage.test/signed-0"] });
    const images = [...host.querySelectorAll("img")];
    expect(images.map((img) => img.getAttribute("src"))).toEqual(["https://storage.test/signed-0"]);
    expect(images[0].getAttribute("alt")).toBe("Photo 1 of 2 in the reported message");
    expect(texts()).toEqual([]);
    expect(host.textContent).toContain("1 photo isn't available.");
  });

  it("shows no photo line for a report with none", async () => {
    await mount(REPORTS);
    expect(host.querySelectorAll("img")).toHaveLength(0);
    expect(host.textContent).not.toContain("available");
    expect(host.textContent).not.toContain("Earlier messages");
  });

  it("asks before deleting a message, and deletes nothing when the church admin backs out", async () => {
    await mount(REPORTS);
    await act(async () => deleteButtons()[0].click());
    expect(document.body.textContent).toContain("Delete this message?");
    expect(document.body.textContent).toContain("Removed by the church");
    await act(async () => buttons("Cancel")[0].click());
    await flush();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(texts()).toEqual(["Reported words", "Other words"]);
  });

  it("offers only Dismiss for a message that went with its event or group", async () => {
    await mount([{ ...REPORTS[0], message_deleted: true }]);
    expect(texts()).toEqual(["Reported words"]);
    expect(deleteButtons()).toHaveLength(0);
    await act(async () => dismissButtons()[0].click());
    expect(fetchMock).toHaveBeenCalledWith("/api/admin/reports/r1/dismiss", { method: "POST" });
    expect(texts()).toEqual([]);
  });

  it("deletes the message once confirmed and takes the report off the open list", async () => {
    await mount(REPORTS);
    await act(async () => deleteButtons()[0].click());
    await act(async () => deleteButtons().at(-1)!.click());
    await flush();
    expect(fetchMock).toHaveBeenCalledWith("/api/admin/reports/r1/remove", { method: "POST" });
    expect(texts()).toEqual(["Other words"]);
    expect(toast.success).toHaveBeenCalledWith("Message deleted.");
    expect(refresh).toHaveBeenCalled();
  });

  it("keeps the report and says why when the delete fails", async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 403 });
    await mount(REPORTS);
    await act(async () => deleteButtons()[0].click());
    await act(async () => deleteButtons().at(-1)!.click());
    await flush();
    expect(texts()).toEqual(["Reported words", "Other words"]);
    expect(toast.error).toHaveBeenCalledWith("Couldn't delete the message. You don't have permission to do that.");
  });

  it("closes the confirmation and drops the report when another church admin closed it first", async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 404 });
    await mount(REPORTS);
    await act(async () => deleteButtons()[0].click());
    await act(async () => deleteButtons().at(-1)!.click());
    await flush();
    expect(document.body.textContent).not.toContain("Delete this message?");
    expect(texts()).toEqual(["Other words"]);
    expect(toast.info).toHaveBeenCalledWith("That report was already closed.");
    expect(toast.error).not.toHaveBeenCalled();
    expect(refresh).toHaveBeenCalled();
  });

  it("lists removed messages with who removed each and when, even with no open reports", async () => {
    await mount([], REMOVED);
    expect(host.textContent).toContain("No open reports.");
    const removedBy = [...host.querySelectorAll("[data-testid=removed-by]")].map((el) => el.textContent);
    expect(removedBy).toEqual([
      "Removed by Ana Okafor on Dec 18, 2026, 10:00 AM",
      "Removed by a deleted account on Dec 17, 2026, 10:00 AM",
    ]);
    expect(host.textContent).toContain("Taken down");
    expect(host.textContent).toContain("A photo");
    expect(deleteButtons()).toHaveLength(0);
  });

  it("shows no Removed list when nothing was removed", async () => {
    await mount(REPORTS);
    expect(host.textContent).not.toContain("Removed");
  });
});

const content = (id: string, overrides: Partial<OpenContentReport> = {}): OpenContentReport => ({
  id,
  kind: "announcement_comment",
  author: ben,
  anonymous: false,
  group_name: "Tuesday Group",
  parent_title: "Picnic",
  text: "Rude words",
  note: null,
  created_at: "2026-12-17T15:30:00Z",
  reporter: ana,
  photo_url: null,
  has_photo: false,
  ...overrides,
});

describe("ReportList content reports", () => {
  const where = () => [...host.querySelectorAll("[data-testid=where-posted]")].map((el) => el.textContent);
  const copies = () => [...host.querySelectorAll("[data-testid=content-copy]")].map((el) => el.textContent);

  it("lists content and message reports together, newest first, each with its kind", async () => {
    await mount(REPORTS, [], {}, {
      content: [
        content("c1"),
        content("c2", { kind: "prayer_request", created_at: "2026-12-16T20:00:00Z", text: "Sealed words", anonymous: true, author: null }),
      ],
    });
    const items = [...host.querySelectorAll('[aria-label="Open reports"] > li')].map(
      (li) => li.querySelector("[data-slot=badge]")?.textContent,
    );
    expect(items).toEqual(["Announcement comment", "Message", "Prayer request", "Message"]);
    expect(where()).toEqual(["Comment on “Picnic” in Tuesday Group", "Prayer request in Tuesday Group"]);
    expect(host.textContent).toContain("Reported by Ana Okafor · Dec 17, 2026, 10:30 AM");
    expect(copies()).toEqual(["Ben HaleRude words", "AnonymousSealed words"]);
  });

  it("says when a prayer copy can't be opened", async () => {
    await mount([], [], {}, { content: [content("c1", { kind: "prayer_comment", text: null })] });
    expect(host.textContent).toContain("The text isn’t available.");
  });

  it("offers Delete photo only for a profile that still has one", async () => {
    await mount([], [], {}, {
      content: [
        content("p1", { kind: "profile", text: "Ben Hale", has_photo: true, photo_url: "https://x/a.jpg" }),
        content("p2", { kind: "profile", text: "Ana Okafor", has_photo: false }),
      ],
      contentPhotos: { p1: "https://storage.test/signed-a" },
    });
    expect(where()).toEqual(["Directory", "Directory"]);
    expect(buttons("Delete photo")).toHaveLength(1);
    expect(dismissButtons()).toHaveLength(2);
    expect(host.querySelector("img")?.getAttribute("src")).toBe("https://storage.test/signed-a");
  });

  it("dismisses a content report through its own route", async () => {
    await mount([], [], {}, { content: [content("c1")] });
    await act(async () => dismissButtons()[0].click());
    expect(fetchMock).toHaveBeenCalledWith("/api/admin/reports/content/c1/dismiss", { method: "POST" });
    expect(copies()).toEqual([]);
  });

  it("asks before deleting a comment, then deletes it", async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ ok: true, deleted: true }) });
    await mount([], [], {}, { content: [content("c1")] });
    await act(async () => buttons("Delete comment")[0].click());
    expect(document.body.textContent).toContain("Delete this comment?");
    await act(async () => buttons("Delete comment").at(-1)!.click());
    await flush();
    expect(fetchMock).toHaveBeenCalledWith("/api/admin/reports/content/c1/delete", { method: "POST" });
    expect(toast.success).toHaveBeenCalledWith("Comment deleted.");
    expect(copies()).toEqual([]);
    expect(refresh).toHaveBeenCalled();
  });

  it("says so when the request was already deleted, and closes the report", async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ ok: true, deleted: false }) });
    await mount([], [], {}, { content: [content("c1", { kind: "prayer_request" })] });
    await act(async () => buttons("Delete request")[0].click());
    expect(document.body.textContent).toContain("Delete this prayer request?");
    await act(async () => buttons("Delete request").at(-1)!.click());
    await flush();
    expect(toast.info).toHaveBeenCalledWith("It was already deleted. The report is closed.");
    expect(copies()).toEqual([]);
  });

  it("lists deleted posts with removed messages, newest first", async () => {
    await mount([], REMOVED, {}, {
      deletedContent: [
        {
          id: "d1",
          kind: "prayer_comment",
          author: ben,
          anonymous: false,
          group_name: "Grace",
          parent_title: null,
          text: "Gone words",
          resolved_at: "2026-12-19T15:00:00Z",
          resolver: ana,
        },
      ],
    });
    const removedBy = [...host.querySelectorAll("[data-testid=removed-by]")].map((el) => el.textContent);
    expect(removedBy[0]).toBe("Deleted by Ana Okafor on Dec 19, 2026, 10:00 AM");
    expect(removedBy).toHaveLength(3);
    expect(host.textContent).toContain("Gone words");
  });
});
