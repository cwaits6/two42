// @vitest-environment jsdom
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CoverDraft, CoverShape } from "@/lib/events/coverPhoto";
import type { Frame, SourceArea } from "@/lib/photoCrop";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// jsdom has no canvas; the crop math stays real, only the draw is replaced.
const drawCrop = vi.hoisted(() =>
  vi.fn(async (_img: HTMLImageElement, _area: SourceArea, _size: Frame, name: string) => new File(["crop"], name, { type: "image/jpeg" })),
);
vi.mock("@/lib/drawCrop", () => ({ drawCrop }));
const error = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { error } }));
vi.mock("@/lib/log", () => ({ logWarn: vi.fn() }));

const { CoverPhotoField } = await import("./CoverPhotoField");

let size = { width: 4032, height: 3024 };
let decodes = true;
Object.defineProperty(HTMLImageElement.prototype, "naturalWidth", { configurable: true, get: () => size.width });
Object.defineProperty(HTMLImageElement.prototype, "naturalHeight", { configurable: true, get: () => size.height });
HTMLImageElement.prototype.decode = async () => {
  if (!decodes) throw new Error("not a picture");
};

let root: Root;
let draft: CoverDraft<File>;
let container: HTMLElement;

beforeEach(() => {
  size = { width: 4032, height: 3024 };
  decodes = true;
  drawCrop.mockClear();
  error.mockClear();
  URL.createObjectURL = () => "blob:picked";
  URL.revokeObjectURL = () => {};
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

async function mount(start: CoverDraft<File> = { photo: "none", description: "" }, stored: { src: string | null; shape: CoverShape } | null = null) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  function Form() {
    const [value, setValue] = useState(start);
    draft = value;
    return createElement(CoverPhotoField, { value, onChange: setValue, stored });
  }
  await act(async () => root.render(createElement(Form)));
}

const button = (label: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === label);
const press = (label: string) => act(async () => button(label)!.click());
const frame = () => document.querySelector<HTMLElement>('[aria-label="Photo position"]');
const pressed = () => [...document.querySelectorAll('[aria-label="Shape"] [aria-pressed="true"]')].map((b) => b.textContent);
const words = () => container.querySelector<HTMLTextAreaElement>("#cover_photo_description");

async function pick() {
  const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, "files", { configurable: true, value: [new File(["x"], "p.png")] });
  await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
}
const ratio = () => parseFloat(frame()!.style.width) / parseFloat(frame()!.style.height);
const saved = () => drawCrop.mock.calls[0][2];

describe("CoverPhotoField", () => {
  it("has only Add before there is a photo", async () => {
    await mount();
    expect(button("Add cover photo")).toBeDefined();
    expect(button("Remove cover photo")).toBeUndefined();
    expect(words()).toBeNull();
  });

  it("starts a landscape picture on Wide, and crops it to 16 by 9", async () => {
    await mount();
    await pick();
    expect(pressed()).toEqual(["Wide"]);
    expect(ratio()).toBeCloseTo(16 / 9);
    await press("Save photo");
    await vi.waitFor(() => expect(draft.photo).toMatchObject({ shape: "wide" }));
    expect(saved()).toEqual({ width: 1200, height: 675 });
  });

  it("starts an upright picture on Card, and crops it to 5 by 7", async () => {
    size = { width: 3024, height: 4032 };
    await mount();
    await pick();
    expect(pressed()).toEqual(["Card"]);
    expect(ratio()).toBeCloseTo(5 / 7);
    await press("Save photo");
    await vi.waitFor(() => expect(draft.photo).toMatchObject({ shape: "card" }));
    expect(saved()).toEqual({ width: 857, height: 1200 });
  });

  it("follows a shape changed in the crop step, starting the crop over", async () => {
    await mount();
    await pick();
    await act(async () => frame()!.dispatchEvent(new KeyboardEvent("keydown", { key: "+", bubbles: true })));
    await press("Card");
    expect(ratio()).toBeCloseTo(5 / 7);
    await press("Save photo");
    await vi.waitFor(() => expect(draft.photo).toMatchObject({ shape: "card" }));
    // The whole height of the picture: no zoom is left over from the other shape.
    expect(drawCrop.mock.calls[0][1].height).toBeCloseTo(3024);
    expect(saved()).toEqual({ width: 857, height: 1200 });
  });

  it("keeps the words when the photo is changed, and clears them when it is removed", async () => {
    await mount({ photo: "stored", description: "An oak" }, { src: "signed", shape: "card" });
    await pick();
    await press("Save photo");
    await vi.waitFor(() => expect(draft.photo).not.toBe("stored"));
    expect(words()!.value).toBe("An oak");
    await press("Remove cover photo");
    expect(draft).toEqual({ photo: "none", description: "" });
    expect(document.activeElement).toBe(button("Add cover photo"));
  });

  it("reads the description for the preview, and skips a preview without one", async () => {
    await mount({ photo: "stored", description: " An oak " }, { src: "signed", shape: "card" });
    expect(container.querySelector("img")!.getAttribute("alt")).toBe("An oak");
    await act(async () => root.unmount());
    await mount({ photo: "stored", description: "" }, { src: "signed", shape: "card" });
    expect(container.querySelector("img")!.getAttribute("alt")).toBe("");
  });

  it("changes nothing when the crop step is cancelled", async () => {
    await mount({ photo: "stored", description: "An oak" }, { src: "signed", shape: "card" });
    await pick();
    await press("Cancel");
    expect(draft).toEqual({ photo: "stored", description: "An oak" });
  });

  it("still offers its controls when the stored photo's link couldn't be made", async () => {
    await mount({ photo: "stored", description: "" }, { src: null, shape: "wide" });
    expect(container.querySelector("img")).toBeNull();
    expect(button("Change cover photo")).toBeDefined();
    expect(button("Remove cover photo")).toBeDefined();
  });

  it("takes at most 300 characters of description, and says it is optional", async () => {
    await mount({ photo: "stored", description: "" }, { src: "signed", shape: "wide" });
    expect(words()!.maxLength).toBe(300);
    expect(document.getElementById(words()!.getAttribute("aria-describedby")!)!.textContent).toBe(
      "Optional. For people who use a screen reader.",
    );
  });

  it("says so when the file is not a picture", async () => {
    decodes = false;
    await mount();
    await pick();
    await vi.waitFor(() => expect(error).toHaveBeenCalledWith("Couldn't upload the photo. Try again."));
    expect(draft.photo).toBe("none");
  });
});
