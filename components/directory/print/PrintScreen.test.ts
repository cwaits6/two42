// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PrintScreen } from "./PrintScreen";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const GROUP = "11111111-1111-4111-8111-111111111111";
const GROUP_B = "22222222-2222-4222-8222-222222222222";
const entry = {
  id: "p1",
  title: "Ada Barnes",
  householdPhoto: null,
  people: [{ id: "p1", name: "Ada Barnes", initials: "AB", photo: null, phone: null, email: "ada@example.com", birthday: null }],
  alsoListed: [],
  homePhone: null,
  address: null,
  anniversary: null,
};
const listReply = (entries: unknown[]) => () =>
  Promise.resolve(Response.json({ list: { groups: ["Young Couples"], churchName: "Grace Fellowship", printedOn: "December 26, 2026", entries } }));

let root: Root;
let requests: string[];
let reply: () => Promise<Response>;
let prints: number;

beforeEach(async () => {
  requests = [];
  prints = 0;
  reply = listReply([entry]);
  vi.stubGlobal("fetch", (url: string) => {
    requests.push(url);
    return reply();
  });
  vi.stubGlobal("requestAnimationFrame", (run: () => void) => setTimeout(run, 0));
  vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id));
  window.print = () => {
    prints += 1;
  };
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      createElement(PrintScreen, {
        groupId: GROUP,
        groups: [
          { id: GROUP, name: "Young Couples" },
          { id: GROUP_B, name: "Group B" },
        ],
      }),
    ),
  );
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

const printButton = () => Array.from(document.querySelectorAll("button")).find((b) => b.textContent === "Print")!;
const checkbox = (name: string) =>
  Array.from(document.querySelectorAll("label")).find((l) => l.textContent === name)!.querySelector("[role=checkbox]") as HTMLElement;
const radio = (name: string) =>
  Array.from(document.querySelectorAll("label")).find((l) => l.textContent === name)!.querySelector("input") as HTMLInputElement;
const message = () => document.querySelector("[role=status], [role=alert]")?.textContent ?? "";
const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 5)));

describe("PrintScreen", () => {
  it("starts with Contact list, the current group checked, the member's other groups offered, and With photos", () => {
    expect(radio("Contact list").checked).toBe(true);
    expect(checkbox("Young Couples").getAttribute("aria-checked")).toBe("true");
    expect(checkbox("Group B").getAttribute("aria-checked")).toBe("false");
    expect(radio("With photos").checked).toBe(true);
    expect(radio("Without photos").checked).toBe(false);
    expect(printButton().disabled).toBe(false);
    expect(message()).toBe("");
  });

  it("turns Print off and asks for a group when none is checked", async () => {
    await act(async () => checkbox("Young Couples").click());
    expect(printButton().disabled).toBe(true);
    expect(message()).toBe("Choose at least one group.");
    await act(async () => checkbox("Group B").click());
    expect(printButton().disabled).toBe(false);
    expect(message()).toBe("");
  });

  it("makes the list once for the checked groups, then opens the print dialog with only the list to print", async () => {
    await act(async () => checkbox("Group B").click());
    await act(async () => radio("Without photos").click());
    await act(async () => printButton().click());
    await settle();
    expect(requests).toEqual([`/api/groups/${GROUP}/contact-list?groups=${GROUP},${GROUP_B}&photos=0`]);
    expect(prints).toBe(1);
    const printed = document.querySelector("body > .print-root");
    expect(printed?.textContent).toContain("Ada Barnes");
    expect(printed?.textContent).toContain("Page 1 of 1");
    expect(message()).toBe("");
  });

  it("says the list is being made, and a second tap starts no second list", async () => {
    let answer: (response: Response) => void = () => {};
    reply = () => new Promise((resolve) => (answer = resolve));
    await act(async () => printButton().click());
    expect(message()).toBe("Making the contact list…");
    expect(printButton().disabled).toBe(true);
    await act(async () => printButton().click());
    expect(requests).toHaveLength(1);
    await act(async () => answer(await listReply([entry])()));
    await settle();
    expect(prints).toBe(1);
  });

  it("drops the list and keeps the choices, with no message, when the dialog closes", async () => {
    await act(async () => checkbox("Group B").click());
    await act(async () => printButton().click());
    await settle();
    await act(async () => window.dispatchEvent(new Event("afterprint")));
    expect(document.querySelector(".print-root")).toBeNull();
    expect(checkbox("Group B").getAttribute("aria-checked")).toBe("true");
    expect(message()).toBe("");
    expect(printButton().disabled).toBe(false);
  });

  it("opens no dialog for an empty list", async () => {
    reply = listReply([]);
    await act(async () => printButton().click());
    await settle();
    expect(message()).toBe("No one in these groups is listed in the directory.");
    expect(prints).toBe(0);
    expect(document.querySelector(".print-root")).toBeNull();
  });

  it("prints nothing after a failed read, keeps the choices, and prints on a retry", async () => {
    reply = () => Promise.resolve(new Response("Couldn't make the contact list", { status: 409 }));
    await act(async () => checkbox("Group B").click());
    await act(async () => printButton().click());
    await settle();
    expect(document.querySelector("[role=alert]")?.textContent).toBe("Couldn't make the contact list. Try again.");
    expect(prints).toBe(0);
    expect(checkbox("Group B").getAttribute("aria-checked")).toBe("true");

    reply = listReply([entry]);
    await act(async () => printButton().click());
    await settle();
    expect(prints).toBe(1);
    expect(message()).toBe("");
  });

  it("says to check the connection when two42 can't be reached", async () => {
    reply = () => Promise.reject(new TypeError("Failed to fetch"));
    await act(async () => printButton().click());
    await settle();
    expect(document.querySelector("[role=alert]")?.textContent).toBe(
      "Couldn't make the contact list. Check your connection and try again.",
    );
    expect(prints).toBe(0);
  });

  describe("with photos", () => {
    const JPEG = "data:image/jpeg;base64,/9j/4AAQ";
    const withPhoto = (id: string, name: string, initials: string, photo: string) => ({
      ...entry,
      id,
      title: name,
      people: [{ ...entry.people[0], id, name, initials, photo }],
    });
    let drawn: { link: string; width: number; height: number }[];

    /** A browser image that loads, or errors when its link says so, and a canvas that answers a JPEG. */
    beforeEach(() => {
      drawn = [];
      class FakeImage {
        crossOrigin = "";
        naturalWidth = 640;
        naturalHeight = 480;
        onload: (() => void) | null = null;
        onerror: (() => void) | null = null;
        link = "";
        set src(link: string) {
          this.link = link;
          setTimeout(() => (link.includes("broken") ? this.onerror?.() : this.onload?.()), 0);
        }
      }
      vi.stubGlobal("Image", FakeImage);
      vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
        const { width, height } = this;
        return { drawImage: (image: FakeImage) => drawn.push({ link: image.link, width, height }) };
      } as unknown as HTMLCanvasElement["getContext"]);
      vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue(JPEG);
    });

    it("prints each photo as the small JPEG made on this device", async () => {
      reply = listReply([withPhoto("p1", "Ada Barnes", "AB", "https://photos.example/ada")]);
      await act(async () => printButton().click());
      await settle();
      await settle();
      expect(requests).toEqual([`/api/groups/${GROUP}/contact-list?groups=${GROUP}`]);
      expect(drawn).toEqual([{ link: "https://photos.example/ada", width: 160, height: 120 }]);
      const avatar = document.querySelector("body > .print-root img.cl-avatar");
      expect(avatar?.getAttribute("src")).toBe(JPEG);
      expect(document.querySelector(".print-root")?.innerHTML).not.toContain("photos.example");
      expect(prints).toBe(1);
    });

    it("prints initials for a photo that does not load, and still opens the dialog once", async () => {
      reply = listReply([
        withPhoto("p1", "Ada Barnes", "AB", "https://photos.example/broken"),
        withPhoto("p2", "Cy Dale", "CD", "https://photos.example/cy"),
      ]);
      await act(async () => printButton().click());
      await settle();
      await settle();
      const printed = document.querySelector("body > .print-root")!;
      expect(printed.querySelectorAll("img")).toHaveLength(1);
      expect(Array.from(printed.querySelectorAll("span.cl-avatar")).map((a) => a.textContent)).toEqual(["AB"]);
      expect(printed.textContent).toContain("Ada Barnes");
      expect(prints).toBe(1);
      expect(message()).toBe("");
    });
  });

  describe("name cards", () => {
    const HIDDEN_LINE = "Includes people who hide their details from the directory, with only their name and photo.";
    const card = { name: "Ada Barnes", initials: "AB", photo: null as string | null, groups: [] };
    const cardsReply = (cards: unknown[]) => () => Promise.resolve(Response.json({ cards }));
    const choose = (name: string) => act(async () => radio(name).click());
    const describedBy = (name: string) => document.getElementById(radio(name).getAttribute("aria-describedby")!)?.textContent;
    const text = () => document.body.textContent ?? "";

    it("say they include hidden people, and the contact list does not", async () => {
      expect(text()).not.toContain(HIDDEN_LINE);
      await choose("Name cards");
      expect(text()).toContain(HIDDEN_LINE);
      await choose("Contact list");
      expect(text()).not.toContain(HIDDEN_LINE);
    });

    it("have no photos choice, which comes back as it was with the contact list", async () => {
      await choose("Without photos");
      await choose("Name cards");
      expect(text()).not.toMatch(/With photos|Without photos/);
      await choose("Contact list");
      expect(radio("Without photos").checked).toBe(true);
    });

    it("start with Fold in half, each style with its help", async () => {
      await choose("Name cards");
      expect(radio("Fold in half").checked).toBe(true);
      expect(radio("Print on both sides").checked).toBe(false);
      expect(describedBy("Fold in half")).toBe("Cut along the long dashed lines, then fold each card in half.");
      expect(describedBy("Print on both sides")).toBe("Set your printer to print on both sides, flipping on the long edge.");
    });

    it("print in the chosen style, for the checked groups", async () => {
      reply = cardsReply([card]);
      await choose("Name cards");
      await act(async () => printButton().click());
      await settle();
      expect(requests).toEqual([`/api/groups/${GROUP}/name-cards?groups=${GROUP}`]);
      expect(prints).toBe(1);
      expect(document.querySelectorAll(".print-root .nc-fold")).toHaveLength(1);

      await act(async () => window.dispatchEvent(new Event("afterprint")));
      expect(document.querySelector(".print-root")).toBeNull();
      expect(message()).toBe("");
      await choose("Print on both sides");
      await act(async () => printButton().click());
      await settle();
      expect(document.querySelectorAll(".print-root .nc-both-sides")).toHaveLength(2);
      expect(prints).toBe(2);
    });

    it("have their own message for no one, dropped when the format changes, and open no dialog", async () => {
      reply = cardsReply([]);
      await choose("Name cards");
      await act(async () => printButton().click());
      await settle();
      expect(message()).toBe("There's no one in these groups to make cards for.");
      expect(prints).toBe(0);
      await choose("Contact list");
      expect(message()).toBe("");
    });

    it("use the contact list's messages for making, a failed read and no connection, and print nothing", async () => {
      await choose("Name cards");
      let answer: (response: Response) => void = () => {};
      reply = () => new Promise((resolve) => (answer = resolve));
      await act(async () => printButton().click());
      expect(message()).toBe("Making the contact list…");
      await act(async () => answer(new Response("no", { status: 500 })));
      await settle();
      expect(message()).toBe("Couldn't make the contact list. Try again.");
      reply = () => Promise.reject(new TypeError("Failed to fetch"));
      await act(async () => printButton().click());
      await settle();
      expect(message()).toBe("Couldn't make the contact list. Check your connection and try again.");
      expect(prints).toBe(0);
      expect(radio("Name cards").checked).toBe(true);
    });

    it("wait for every photo to load or fail before the dialog opens, and print initials for a failed one", async () => {
      const waiting = new Map<string, { onload: (() => void) | null; onerror: (() => void) | null }>();
      class HeldImage {
        naturalWidth = 400;
        naturalHeight = 400;
        onload: (() => void) | null = null;
        onerror: (() => void) | null = null;
        set src(link: string) {
          waiting.set(link, this);
        }
      }
      vi.stubGlobal("Image", HeldImage);
      const widths: number[] = [];
      vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
        widths.push(this.width);
        return { drawImage: () => {} };
      } as unknown as HTMLCanvasElement["getContext"]);
      vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/jpeg;base64,/9j/4AAQ");
      let drawn: () => void = () => {};
      Object.defineProperty(HTMLImageElement.prototype, "decode", {
        configurable: true,
        value: () => new Promise<void>((resolve) => (drawn = resolve)),
      });
      try {
        reply = cardsReply([{ ...card, photo: "ada" }, { ...card, name: "Cy Dale", initials: "CD", photo: "cy" }]);
        await choose("Name cards");
        await act(async () => printButton().click());
        await settle();
        await act(async () => waiting.get("ada")!.onload!());
        await settle();
        expect(prints).toBe(0);
        await act(async () => waiting.get("cy")!.onerror!());
        await settle();
        expect(prints).toBe(0);
        await act(async () => drawn());
        await settle();
        expect(prints).toBe(1);
        // Never made larger than it is stored.
        expect(widths).toEqual([400]);
        expect(document.querySelectorAll(".print-root img")).toHaveLength(1);
        expect(document.querySelector(".print-root span.nc-photo")?.textContent).toBe("CD");
      } finally {
        delete (HTMLImageElement.prototype as { decode?: unknown }).decode;
      }
    });

    it("can be printed again after a print from the keyboard closes while the photos are drawn", async () => {
      // jsdom loads no images, so the photo is made at once and only its drawing is held.
      class LoadedImage {
        naturalWidth = 400;
        naturalHeight = 400;
        onload: (() => void) | null = null;
        set src(_link: string) {
          setTimeout(() => this.onload?.(), 0);
        }
      }
      vi.stubGlobal("Image", LoadedImage);
      vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage: () => {} } as unknown as null);
      vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/jpeg;base64,/9j/4AAQ");
      let drawn: () => void = () => {};
      Object.defineProperty(HTMLImageElement.prototype, "decode", {
        configurable: true,
        value: () => new Promise<void>((resolve) => (drawn = resolve)),
      });
      try {
        reply = cardsReply([{ ...card, photo: "ada" }]);
        await choose("Name cards");
        await act(async () => printButton().click());
        await settle();
        await settle();
        expect(document.querySelector(".print-root img")).not.toBeNull();
        expect(message()).toBe("Making the contact list…");

        // In one act, so the drawing ends before React has cleaned up the dropped print.
        await act(async () => {
          window.dispatchEvent(new Event("afterprint"));
          drawn();
          await new Promise((resolve) => setTimeout(resolve, 5));
        });
        await settle();
        expect(message()).toBe("");
        expect(printButton().disabled).toBe(false);
        expect(prints).toBe(0);

        await act(async () => printButton().click());
        await settle();
        await settle();
        await act(async () => drawn());
        await settle();
        expect(prints).toBe(1);
      } finally {
        delete (HTMLImageElement.prototype as { decode?: unknown }).decode;
      }
    });
  });
});
