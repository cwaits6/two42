// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AttendeeListActions } from "./AttendeeListActions";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const LIST = {
  title: "Fall Picnic", isCancelled: false, date: "Sunday, October 4", time: "12:00 PM", group: "Young Couples", printed: "Printed October 4, 2026",
  lists: [{ heading: "Going · 1", entries: [{ number: null, household: null, people: ["Ada Barnes"], lines: [] }] }],
};
const file = async () => new Response("Name", { headers: { "Content-Type": "text/csv", "Content-Disposition": 'attachment; filename="attendee-list-a.csv"' } });
const paper = async () => Response.json({ list: LIST });
const FAILED = "Couldn't make the attendee list. Try again.";

let root: Root;
let requests: string[];
let reply: () => Promise<Response>;
let downloads: string[];
const print = vi.fn();

beforeEach(async () => {
  requests = [];
  downloads = [];
  print.mockClear();
  vi.stubGlobal("fetch", (url: string) => {
    requests.push(url);
    return reply();
  });
  vi.stubGlobal("requestAnimationFrame", (run: () => void) => setTimeout(run, 0));
  vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id));
  window.print = print;
  URL.createObjectURL = () => "blob:list";
  URL.revokeObjectURL = () => undefined;
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    downloads.push(this.download);
  });
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(createElement(AttendeeListActions, { groupId: "g1", eventId: "e1", date: "2026-10-04" })));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

const buttons = () => Array.from(document.querySelectorAll("button"));
const tap = (at: number) => act(async () => buttons()[at].click());
const message = () => document.querySelector("[role=alert]")!.textContent;
const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 5)));

describe("AttendeeListActions", () => {
  it("downloads the file under its own name", async () => {
    expect(buttons().map((b) => b.textContent)).toEqual(["Download attendee list", "Print attendee list"]);
    reply = file;
    await tap(0);
    await settle();
    expect(downloads).toEqual(["attendee-list-a.csv"]);
    expect(message()).toBe("");
  });

  it("opens the print dialog once with the list alone, drops it when the dialog closes, and prints a new one next time", async () => {
    reply = paper;
    await tap(1);
    await settle();
    expect(print).toHaveBeenCalledTimes(1);
    const printed = document.querySelector("body > .print-root");
    expect(printed?.textContent).toContain("Ada Barnes");
    expect(printed?.querySelector("button")).toBeNull();
    // Each page is drawn at Letter size with its margins inside it.
    expect(printed?.querySelector("style")?.textContent).toContain("@page { size: letter; margin: 0; }");
    await act(async () => window.dispatchEvent(new Event("afterprint")));
    expect(document.querySelector(".print-root")).toBeNull();
    expect(message()).toBe("");
    await tap(1);
    await settle();
    expect(print).toHaveBeenCalledTimes(2);
    expect(requests).toHaveLength(2);
  });

  it.each([[0, 1], [1, 0]])("starts no second list while action %i makes one, and leaves the other on", async (at, other) => {
    let finish = () => {};
    reply = () => new Promise((resolve) => (finish = () => void (at === 0 ? file() : paper()).then(resolve)));
    await act(async () => {
      buttons()[at].click();
      buttons()[at].click();
    });
    expect(buttons()[at].textContent).toBe("Making the list…");
    expect(buttons()[at].disabled).toBe(true);
    expect(buttons()[other].disabled).toBe(false);
    await tap(at);
    expect(requests).toHaveLength(1);
    await act(async () => finish());
    await settle();
    expect(buttons()[at].disabled).toBe(false);
  });

  it.each([[0], [1]])("says why action %i failed until the next try, with no file and no dialog", async (at) => {
    reply = async () => new Response("", { status: 500 });
    await tap(at);
    await settle();
    expect(message()).toBe(FAILED);
    expect(downloads).toEqual([]);
    expect(print).not.toHaveBeenCalled();
    reply = () => new Promise(() => {});
    await tap(at);
    expect(message()).toBe("");
  });
});
