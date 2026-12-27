// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { CoverPhoto } from "./CoverPhoto";
import { CoverThumb } from "./CoverThumb";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.replaceChildren();
});

async function mount(description: string | null, shape: "wide" | "card" = "card") {
  const container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root!.render(createElement(CoverPhoto, { cover: { src: "signed", shape, description }, title: "Picnic" })));
  return container;
}
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const named = (within: HTMLElement) => document.getElementById(within.getAttribute("aria-labelledby")!)!.textContent;

describe("CoverPhoto", () => {
  it("has its description read beside the button, which keeps its own name", async () => {
    const container = await mount("An oak by a lake");
    expect(container.querySelector("img")!.alt).toBe("An oak by a lake");
    const button = container.querySelector("button")!;
    expect(button.getAttribute("aria-label")).toBe("View cover photo");
    expect(button.querySelector("img")).toBeNull();
  });

  it("is skipped without a description, in the larger view too", async () => {
    const container = await mount(null);
    expect(container.querySelector("img")!.getAttribute("alt")).toBe("");
    await act(async () => container.querySelector("button")!.click());
    expect(dialog()!.querySelector("img")!.getAttribute("alt")).toBe("");
    expect(named(dialog()!)).toBe("Picnic");
  });

  it("opens larger, and closes", async () => {
    const container = await mount("An oak");
    await act(async () => container.querySelector("button")!.click());
    expect(named(dialog()!)).toBe("An oak");
    expect(dialog()!.querySelector("img")!.getAttribute("src")).toBe("signed");
    const close = [...dialog()!.querySelectorAll("button")].find((b) => b.textContent === "Close")!;
    await act(async () => close.click());
    expect(dialog()).toBeNull();
  });

  it.each(["wide", "card"] as const)("shows a %s photo in its own proportions, never cut", async (shape) => {
    const img = (await mount(null, shape)).querySelector("img")!;
    expect(img.className).toContain("h-auto w-full");
    expect(img.className).not.toContain("object-cover");
    expect(img.width / img.height).toBeCloseTo(shape === "wide" ? 16 / 9 : 5 / 7, 2);
  });
});

describe("CoverThumb", () => {
  const thumb = (shape: "wide" | "card", description: string | null = null) =>
    renderToStaticMarkup(createElement(CoverThumb, { cover: { src: "signed", shape, description }, className: "h-12" }));

  it("is a square from the middle of a Wide photo, and the whole of a Card", () => {
    expect(thumb("wide")).toMatch(/object-center aspect-square object-cover/);
    expect(thumb("card")).toMatch(/aspect-\[5\/7\] object-contain/);
  });

  it("has the same height either way", () => {
    for (const shape of ["wide", "card"] as const) expect(thumb(shape)).toMatch(/class="[^"]*\bh-12\b/);
  });

  it("reads the description, or is skipped", () => {
    expect(thumb("card", "An oak")).toContain('alt="An oak"');
    expect(thumb("card")).toContain('alt=""');
  });
});
