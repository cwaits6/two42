// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MapPicture } from "./locationLookups";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const locationMap = vi.fn<(location: string, size: { width: number; height: number }) => Promise<MapPicture | null>>();
vi.mock("./locationLookups", () => ({
  locationMap: (location: string, size: { width: number; height: number }) => locationMap(location, size),
}));

const { EventMap } = await import("./EventMap");

const ADDRESS = "100 Main St, Springfield";
const PICTURE = { src: "data:image/png;base64,AQID", address: ADDRESS };

/** The map area's size, which jsdom does not lay out. */
let area = { width: 640, height: 320 };
/** The classes of each element whose size was read, in order, and whether it sat in a size container. */
let measured: { classes: string[]; contained: boolean }[] = [];
let resized: () => void;
let mounted: { root: Root; container: HTMLElement } | null = null;

beforeEach(() => {
  area = { width: 640, height: 320 };
  measured = [];
  locationMap.mockReset();
  locationMap.mockResolvedValue(PICTURE);
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    measured.push({ classes: this.className.split(" "), contained: this.closest(".\\@container") !== null });
    return area as DOMRect;
  });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        resized = callback;
      }
      observe() {}
      disconnect() {}
    }
  );
});

afterEach(() => {
  if (mounted) {
    act(() => mounted!.root.unmount());
    mounted.container.remove();
    mounted = null;
  }
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function show(location: string) {
  await act(async () => mounted!.root.render(createElement(EventMap, { location })));
}

async function mount(location = "100 Main St") {
  const container = document.createElement("div");
  document.body.appendChild(container);
  mounted = { root: createRoot(container), container };
  await show(location);
  return container;
}

const picture = (container: HTMLElement) => container.querySelector("img");

describe("EventMap", () => {
  it("shows the picture with the address and Directions under it", async () => {
    const container = await mount();
    expect(picture(container)!.src).toBe(PICTURE.src);
    const card = container.firstElementChild!;
    expect(card.children).toHaveLength(2);
    expect(card.children[1].textContent).toContain(ADDRESS);
    expect(card.children[1].textContent).toContain("Directions");
  });

  it("opens Google Maps at the location in a new tab, as Directions does", async () => {
    const container = await mount("100 Main St & Oak");
    const [map, directions] = [...container.querySelectorAll("a")];
    expect(picture(container)!.closest("a")).toBe(map);
    expect(map.href).toBe("https://www.google.com/maps/search/?api=1&query=100%20Main%20St%20%26%20Oak");
    expect(map.href).toBe(directions.href);
    for (const link of [map, directions]) {
      expect(link.target).toBe("_blank");
      expect(link.rel).toBe("noopener noreferrer");
    }
  });

  it("lets the keyboard reach the picture and Directions", async () => {
    const container = await mount();
    for (const link of container.querySelectorAll("a")) {
      expect(link.tabIndex).toBe(0);
      link.focus();
      expect(document.activeElement).toBe(link);
    }
  });

  it("measures the shape it shows: 4:3, 2:1 from a middle width and 3:1 on a wide page", async () => {
    const shape = ["aspect-[4/3]", "@lg:aspect-[2/1]", "@3xl:aspect-[3/1]"];
    const aspects = (classes: string[]) => classes.filter((name) => name.includes("aspect-"));
    const img = picture(await mount())!;
    expect(aspects(img.className.split(" "))).toEqual(shape);
    expect(img.closest(".\\@container")).not.toBeNull();
    expect(measured).toHaveLength(1);
    expect(aspects(measured[0].classes)).toEqual(shape);
    expect(measured[0].contained).toBe(true);
  });

  it("names the picture for a screen reader, by the address shown under it", async () => {
    const container = await mount();
    expect(picture(container)!.alt).toBe(`Map of ${ADDRESS} (opens Google Maps)`);
  });

  it.each([
    ["a phone", { width: 356, height: 267 }, { width: 356, height: 267 }],
    ["a middle width", { width: 600.4, height: 300.2 }, { width: 600, height: 300 }],
    ["a wide page, past the widest picture Google draws", { width: 1104, height: 368 }, { width: 640, height: 213 }],
  ])("asks for the map area's own shape on %s", async (_name, size, asked) => {
    area = size;
    await mount();
    expect(locationMap.mock.calls).toEqual([["100 Main St", asked]]);
  });

  it("shows the picture whole, never cropped or stretched", async () => {
    const classes = picture(await mount())!.className.split(" ");
    expect(classes).toContain("object-contain");
    expect(classes).not.toContain("object-cover");
    expect(classes).not.toContain("object-fill");
  });

  it("shows no frame before the answer, or at all when there is no map", async () => {
    expect(renderToString(createElement(EventMap, { location: "Room 242" }))).toBe("");
    let answer!: (value: MapPicture | null) => void;
    locationMap.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const container = await mount("Room 242");
    expect(container.innerHTML).toBe("");
    await act(async () => answer(null));
    expect(container.innerHTML).toBe("");
    expect(locationMap).toHaveBeenCalledTimes(1);
  });

  it("shows no map area when the picture can't be drawn", async () => {
    const container = await mount();
    act(() => void picture(container)!.dispatchEvent(new Event("error")));
    expect(container.innerHTML).toBe("");
  });

  it("asks once for a new shape and keeps the old picture until it arrives", async () => {
    const container = await mount();
    let answer!: (value: MapPicture | null) => void;
    locationMap.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    area = { width: 356, height: 267 };
    await act(async () => resized());
    await act(async () => resized());
    expect(locationMap.mock.calls.slice(1)).toEqual([["100 Main St", { width: 356, height: 267 }]]);
    expect(picture(container)!.src).toBe(PICTURE.src);
    await act(async () => answer({ ...PICTURE, src: "data:image/png;base64,BAUG" }));
    expect(picture(container)!.src).toBe("data:image/png;base64,BAUG");
  });

  it("only scales the picture when the width changes and the shape doesn't", async () => {
    await mount();
    area = { width: 520, height: 260 };
    await act(async () => resized());
    expect(locationMap).toHaveBeenCalledTimes(1);
  });

  it("shows no map area when the new shape can't be loaded", async () => {
    const container = await mount();
    locationMap.mockResolvedValue(null);
    area = { width: 356, height: 267 };
    await act(async () => resized());
    expect(container.innerHTML).toBe("");
  });

  it("takes the last location's map and address away while a new location's map loads", async () => {
    const container = await mount("1 First St");
    expect(picture(container)).not.toBeNull();
    locationMap.mockReturnValue(new Promise(() => {}));
    await show("2 Second St");
    expect(locationMap).toHaveBeenLastCalledWith("2 Second St", area);
    expect(container.innerHTML).toBe("");
  });

  it("ignores an answer for an earlier location", async () => {
    let late!: (value: MapPicture | null) => void;
    locationMap.mockReturnValueOnce(new Promise((resolve) => (late = resolve)));
    const container = await mount("1 First St");
    locationMap.mockResolvedValue({ ...PICTURE, address: "2 Second St" });
    await show("2 Second St");
    await act(async () => late({ ...PICTURE, address: "1 First St" }));
    expect(container.textContent).toContain("2 Second St");
    expect(container.textContent).not.toContain("1 First St");
  });
});
