// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import type { ItemMenuEntry } from "@/components/serving/ItemMenu";
import type { TeamPageItem } from "@/lib/serving/teamPage";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let error: { code: string } | null;
const rpc = vi.fn(async (fn: string, args: unknown) => {
  void fn;
  void args;
  return { error };
});
const refresh = vi.fn();
const uploadTeamPdf = vi.hoisted(() => vi.fn(async (...args: unknown[]) => args.length > 0));
const signTeamPdf = vi.hoisted(() => vi.fn(async (): Promise<string | null> => "https://signed.test/x"));
vi.mock("@/lib/storage/upload", () => ({ uploadTeamPdf, signTeamPdf }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ rpc }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
// The menu opens on a real pointer; its items are what matters here.
vi.mock("@/components/serving/ItemMenu", () => ({
  ItemMenu: ({ items, label }: { items: ItemMenuEntry[]; label: string }) =>
    createElement("div", { "data-menu": label }, items.map((item) => createElement("button", { key: item.label, onClick: item.onSelect }, item.label))),
}));

const { TeamFiles } = await import("./TeamFiles");

const LINK: TeamPageItem = { id: "i1", kind: "link", title: "Slides", url: "https://slides.test/1" };
const PDF: TeamPageItem = { id: "i2", kind: "pdf", title: "Handout", url: null };
const LAST: TeamPageItem = { id: "i3", kind: "link", title: "Songs", url: "https://songs.test" };

let root: Root;
let container: HTMLElement;
const fetched = vi.fn();
const tab = { opener: {} as unknown, location: { replace: vi.fn() }, close: vi.fn() };

beforeEach(() => {
  error = null;
  vi.clearAllMocks();
  fetched.mockImplementation(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
  vi.stubGlobal("fetch", fetched);
  tab.opener = {};
  window.open = vi.fn(() => tab as unknown as Window);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

async function mount(items: TeamPageItem[] | null = [LINK, PDF, LAST], canEdit = true) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root.render(createElement(TeamFiles, { teamId: "t1", items, canEdit })));
}

const menu = (title: string) => container.querySelector(`[data-menu="More actions for ${title}"]`)!;
const labels = (title: string) => [...menu(title).querySelectorAll("button")].map((b) => b.textContent);
const buttonIn = (within: ParentNode, label: string) => [...within.querySelectorAll("button")].find((b) => b.textContent === label)!;
const press = (within: ParentNode, label: string) => act(async () => buttonIn(within, label).click());
const dialog = () => document.querySelector('[role="dialog"]')!;
async function fill(id: string, value: string) {
  const field = document.getElementById(id) as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function choose(file: File) {
  const field = document.getElementById("team-item-pdf") as HTMLInputElement;
  Object.defineProperty(field, "files", { value: [file], configurable: true });
  await act(async () => field.dispatchEvent(new Event("change", { bubbles: true })));
}
const submit = (label: string) => act(async () => buttonIn(dialog(), label).click());
const pdfFile = (content = "%PDF-1.4\nstartxref\n9\n%%EOF") => new File([content], "a.pdf", { type: "application/pdf" });

describe("TeamFiles for a reader", () => {
  it("lists the items in order, a link in a new tab, with nothing to edit", async () => {
    await mount(undefined, false);
    expect(container.querySelector("h2")!.textContent).toBe("Files and links");
    expect([...container.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["Slides", "Handout", "Songs"]);
    const link = container.querySelector("a")!;
    expect([link.getAttribute("href"), link.target, link.rel]).toEqual(["https://slides.test/1", "_blank", "noopener noreferrer"]);
    expect(container.querySelectorAll("button")).toHaveLength(1);
    expect(container.querySelector("[data-menu]")).toBeNull();
  });

  it("opens a PDF in a tab opened by the tap itself, which can't reach back", async () => {
    await mount(undefined, false);
    await press(container, "Handout");
    expect(window.open).toHaveBeenCalledWith("about:blank", "_blank");
    expect(signTeamPdf).toHaveBeenCalledWith("t1", "i2");
    expect(tab.opener).toBeNull();
    expect(tab.location.replace).toHaveBeenCalledWith("https://signed.test/x");
  });

  it("closes the tab and says so when the PDF can't be opened", async () => {
    signTeamPdf.mockResolvedValueOnce(null);
    await mount(undefined, false);
    await press(container, "Handout");
    expect(tab.close).toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith("Couldn't open Handout. Try again.");
  });
});

describe("TeamFiles for an editor", () => {
  it("says there is nothing yet and offers both buttons", async () => {
    await mount([]);
    expect(container.textContent).toContain("No files or links yet.");
    expect(buttonIn(container, "Add link").disabled).toBe(false);
    expect(buttonIn(container, "Add PDF").disabled).toBe(false);
  });

  it("dims both buttons and says why at 10 items", async () => {
    await mount(Array.from({ length: 10 }, (_, i) => ({ ...LINK, id: `n${i}`, title: `n${i}` })));
    expect(container.textContent).toContain("A team can have up to 10 files and links. Delete one to add another.");
    expect(buttonIn(container, "Add link").disabled).toBe(true);
    expect(buttonIn(container, "Add PDF").disabled).toBe(true);
  });

  it("says the items couldn't load, with both buttons dimmed", async () => {
    await mount(null);
    expect(container.querySelector('[role="status"]')!.textContent).toBe("Couldn't load the files and links. Try again.");
    expect(buttonIn(container, "Add link").disabled && buttonIn(container, "Add PDF").disabled).toBe(true);
  });

  it("offers no way to change an address or a file", async () => {
    await mount();
    expect(labels("Slides")).toEqual(["Edit title", "Move down", "Delete"]);
    expect(labels("Handout")).toEqual(["Edit title", "Move up", "Move down", "Delete"]);
    expect(labels("Songs")).toEqual(["Edit title", "Move up", "Delete"]);
    await press(menu("Slides"), "Edit title");
    expect(dialog().querySelectorAll("input")).toHaveLength(1);
    expect(dialog().textContent).not.toContain("https://");
  });

  it("adds a link, closes and shows no message", async () => {
    await mount();
    await press(container, "Add link");
    await fill("team-item-title", " Notes ");
    await fill("team-item-link", " https://notes.test ");
    await submit("Add link");
    expect(rpc).toHaveBeenCalledWith("team_link_add", { _team_id: "t1", _title: "Notes", _url: "https://notes.test" });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(refresh).toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("names what is wrong with a link and sends nothing", async () => {
    await mount();
    await press(container, "Add link");
    await fill("team-item-link", "http://notes.test");
    await submit("Add link");
    expect(dialog().textContent).toContain("Title is required.");
    expect(dialog().textContent).toContain("Enter a link that starts with https://.");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("keeps the form when another editor took the last place", async () => {
    error = { code: "TP002" };
    await mount();
    await press(container, "Add link");
    await fill("team-item-title", "Notes");
    await fill("team-item-link", "https://notes.test");
    await submit("Add link");
    expect(toast.error).toHaveBeenCalledWith("A team can have up to 10 files and links. Delete one to add another.");
    expect((document.getElementById("team-item-link") as HTMLInputElement).value).toBe("https://notes.test");
  });

  it("uploads a PDF and has the server list it under the same id", async () => {
    await mount();
    await press(container, "Add PDF");
    await fill("team-item-title", "Handout 2");
    const file = pdfFile();
    await choose(file);
    await submit("Add PDF");
    const id = uploadTeamPdf.mock.calls[0][1];
    expect(uploadTeamPdf).toHaveBeenCalledWith("t1", id, file);
    expect(fetched.mock.calls[0][0]).toBe("/api/teams/t1/files");
    expect(JSON.parse(fetched.mock.calls[0][1].body)).toEqual({ id, title: "Handout 2" });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("says the team is full when Storage refuses the file because another editor took the last place", async () => {
    uploadTeamPdf.mockResolvedValueOnce(false);
    fetched.mockResolvedValueOnce(new Response(JSON.stringify({ error: "Full" }), { status: 409 }));
    await mount();
    await press(container, "Add PDF");
    await fill("team-item-title", "Handout 2");
    await choose(pdfFile());
    await submit("Add PDF");
    expect(toast.error).toHaveBeenCalledExactlyOnceWith("A team can have up to 10 files and links. Delete one to add another.");
    expect((document.getElementById("team-item-title") as HTMLInputElement).value).toBe("Handout 2");
  });

  it.each([
    ["no file", null, "Choose a PDF."],
    ["a text file named .pdf", pdfFile("Hello"), "Choose a PDF."],
    ["a PDF over 10 MB", Object.defineProperty(pdfFile(), "size", { value: 10 * 1024 * 1024 + 1 }), "Choose a PDF of 10 MB or smaller."],
  ])("refuses %s before it is sent", async (_what, file, sentence) => {
    await mount();
    await press(container, "Add PDF");
    await fill("team-item-title", "Handout 2");
    if (file) await choose(file);
    await submit("Add PDF");
    expect(dialog().textContent).toContain(sentence);
    expect(uploadTeamPdf).not.toHaveBeenCalled();
  });

  it("tries again under the same id, though the file is already stored", async () => {
    fetched.mockRejectedValueOnce(new Error("offline"));
    await mount();
    await press(container, "Add PDF");
    await fill("team-item-title", "Handout 2");
    await choose(pdfFile());
    await submit("Add PDF");
    expect(toast.error).toHaveBeenCalledWith("Couldn't add the PDF. Try again.");
    uploadTeamPdf.mockResolvedValueOnce(false);
    await submit("Add PDF");
    expect(uploadTeamPdf.mock.calls[1][1]).toBe(uploadTeamPdf.mock.calls[0][1]);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("changes a title, and says when it couldn't", async () => {
    await mount();
    await press(menu("Handout"), "Edit title");
    await fill("team-item-title", "Leaflet");
    error = { code: "TP001" };
    await submit("Save");
    expect(toast.error).toHaveBeenCalledWith("Couldn't save the title. Try again.");
    error = null;
    await submit("Save");
    expect(rpc).toHaveBeenLastCalledWith("team_item_rename", { _item_id: "i2", _title: "Leaflet" });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("moves an item a place, and says when it couldn't", async () => {
    await mount();
    await press(menu("Handout"), "Move up");
    expect(rpc).toHaveBeenCalledWith("team_items_reorder", { _team_id: "t1", _ids: ["i2", "i1", "i3"] });
    expect(refresh).toHaveBeenCalled();
    error = { code: "57014" };
    await press(menu("Handout"), "Move down");
    expect(toast.error).toHaveBeenCalledWith("Couldn't reorder the files and links. Try again.");
  });

  it("asks before it deletes, then has a PDF's file removed", async () => {
    await mount();
    await press(menu("Handout"), "Delete");
    expect(dialog().textContent).toContain("Delete Handout?");
    expect(rpc).not.toHaveBeenCalled();
    error = { code: "57014" };
    await submit("Delete");
    expect(toast.error).toHaveBeenCalledWith("Couldn't delete Handout. Try again.");
    error = null;
    await submit("Delete");
    expect(rpc).toHaveBeenLastCalledWith("team_item_delete", { _item_id: "i2" });
    expect(fetched).toHaveBeenCalledWith("/api/teams/files/clean-up", expect.objectContaining({ method: "POST" }));
    expect(toast.success).not.toHaveBeenCalled();
  });
});
