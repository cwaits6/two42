// @vitest-environment jsdom
import { act, createElement, type ComponentType } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PhotoButton, PhotoViewer } from "./photo-viewer";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SIGNED = "https://signed/avatar.jpg?token=t";

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
});

const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const named = (name: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (b) => (b.getAttribute("aria-label") ?? b.textContent) === name,
  );
// Closing runs an exit transition before the dialog leaves the page.
const settle = () => act(async () => new Promise((r) => setTimeout(r, 50)));

async function openFromButton() {
  await act(async () => {
    root.render(
      // createElement's types take the photo as a third argument only where children are optional.
      createElement(
        PhotoButton as ComponentType<{ src: string; name: string }>,
        { src: SIGNED, name: "Sam Mockingham" },
        createElement("img", { src: SIGNED, alt: "" }),
      ),
    );
  });
  const trigger = named("View photo of Sam Mockingham")!;
  await act(async () => {
    trigger.focus();
    trigger.click();
  });
  await settle();
  return trigger;
}

describe("PhotoButton", () => {
  it("is a button named for the person that opens their stored photo in a dialog", async () => {
    const trigger = await openFromButton();
    expect(trigger.tagName).toBe("BUTTON");
    expect(trigger.getAttribute("type")).toBe("button");
    const image = dialog()!.querySelector("img")!;
    expect(image.getAttribute("src")).toBe(SIGNED);
    expect(image.getAttribute("alt")).toBe("Photo of Sam Mockingham");
    expect(dialog()!.contains(document.activeElement)).toBe(true);
  });

  it("closes from Close and returns focus to the photo that opened it", async () => {
    const trigger = await openFromButton();
    const close = named("Close")!;
    expect(close.className).toContain("size-11");
    await act(async () => close.click());
    await settle();
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("closes on Escape and returns focus", async () => {
    const trigger = await openFromButton();
    await act(async () => {
      document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    await settle();
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("closes on a press outside the photo and returns focus", async () => {
    const trigger = await openFromButton();
    const backdrop = document.querySelector<HTMLElement>('[data-slot="photo-viewer-backdrop"]')!;
    await act(async () => {
      for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
        backdrop.dispatchEvent(new MouseEvent(type, { bubbles: true }));
      }
    });
    await settle();
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("stays open on a press on the photo itself", async () => {
    await openFromButton();
    const image = dialog()!.querySelector("img")!;
    await act(async () => {
      for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
        image.dispatchEvent(new MouseEvent(type, { bubbles: true }));
      }
    });
    await settle();
    expect(dialog()).not.toBeNull();
  });
});

describe("PhotoViewer", () => {
  const images = [
    { src: "https://signed/one.jpg", alt: "First photo" },
    { src: "https://signed/two.jpg", alt: "Second photo" },
  ];
  const shown = () => dialog()!.querySelector("img")!.getAttribute("src");

  it("starts at the given photo and steps through a list with Previous and Next", async () => {
    await act(async () => {
      root.render(createElement(PhotoViewer, { images, startIndex: 0, open: true, onOpenChange: () => {} }));
    });
    expect(shown()).toBe("https://signed/one.jpg");
    expect(named("Previous photo")!.disabled).toBe(true);
    await act(async () => named("Next photo")!.click());
    expect(shown()).toBe("https://signed/two.jpg");
    expect(named("Next photo")!.disabled).toBe(true);
    await act(async () => named("Previous photo")!.click());
    expect(shown()).toBe("https://signed/one.jpg");
  });

  it("shows the last photo left when the list gets shorter under it", async () => {
    await act(async () => {
      root.render(createElement(PhotoViewer, { images, startIndex: 1, open: true, onOpenChange: () => {} }));
    });
    expect(shown()).toBe("https://signed/two.jpg");
    await act(async () => {
      root.render(createElement(PhotoViewer, { images: images.slice(0, 1), open: true, onOpenChange: () => {} }));
    });
    expect(shown()).toBe("https://signed/one.jpg");
  });

  it("shows no Previous or Next for a single photo, and nothing for an empty list", async () => {
    await act(async () => {
      root.render(createElement(PhotoViewer, { images: images.slice(1), open: true, onOpenChange: () => {} }));
    });
    expect(shown()).toBe("https://signed/two.jpg");
    expect(named("Previous photo")).toBeUndefined();
    expect(named("Next photo")).toBeUndefined();
    await act(async () => {
      root.render(createElement(PhotoViewer, { images: [], open: true, onOpenChange: () => {} }));
    });
    expect(dialog()).toBeNull();
  });
});
