// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { APPEARANCE_KEY } from "@/lib/appearance";
import { DisplayCard } from "./DisplayCard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let deviceDark = false;
const deviceListeners = new Set<() => void>();
let mounted: { root: Root; container: HTMLElement } | null = null;

beforeEach(() => {
  deviceDark = false;
  deviceListeners.clear();
  localStorage.clear();
  document.documentElement.className = "";
  window.matchMedia = (() => ({
    get matches() {
      return deviceDark;
    },
    addEventListener: (_: string, listener: () => void) => deviceListeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => deviceListeners.delete(listener),
  })) as unknown as typeof window.matchMedia;
});

afterEach(() => {
  if (mounted) {
    act(() => mounted!.root.unmount());
    mounted.container.remove();
    mounted = null;
  }
});

function render() {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(createElement(DisplayCard)));
  mounted = { root, container };
  const group = container.querySelector('[role="group"][aria-label="Appearance"]')!;
  const options = Array.from(group.querySelectorAll("button"));
  return {
    labels: options.map((o) => o.textContent),
    chosen: () => options.filter((o) => o.getAttribute("aria-pressed") === "true").map((o) => o.textContent),
    choose: (label: string) => act(() => options.find((o) => o.textContent === label)!.click()),
  };
}

const isDark = () => document.documentElement.classList.contains("dark");

describe("Settings → Display → Appearance", () => {
  it("offers System, Light and Dark, with System chosen on a new device", () => {
    const card = render();
    expect(card.labels).toEqual(["System", "Light", "Dark"]);
    expect(card.chosen()).toEqual(["System"]);
  });

  it("marks the choice saved on this device", () => {
    localStorage.setItem(APPEARANCE_KEY, "dark");
    expect(render().chosen()).toEqual(["Dark"]);
  });

  it("applies Dark at once and keeps it for the next load", () => {
    const card = render();
    card.choose("Dark");
    expect(isDark()).toBe(true);
    expect(localStorage.getItem(APPEARANCE_KEY)).toBe("dark");
    expect(card.chosen()).toEqual(["Dark"]);
  });

  it("applies Light on a device set to dark", () => {
    deviceDark = true;
    const card = render();
    card.choose("Light");
    expect(isDark()).toBe(false);
    expect(localStorage.getItem(APPEARANCE_KEY)).toBe("light");
  });

  it("goes back to the device's setting with System, and follows it while the page is open", () => {
    localStorage.setItem(APPEARANCE_KEY, "light");
    deviceDark = true;
    const card = render();
    card.choose("System");
    expect(localStorage.getItem(APPEARANCE_KEY)).toBeNull();
    expect(isDark()).toBe(true);

    deviceDark = false;
    act(() => deviceListeners.forEach((listener) => listener()));
    expect(isDark()).toBe(false);
  });

  it("ignores the device's setting once Light or Dark is chosen", () => {
    const card = render();
    card.choose("Dark");
    deviceDark = false;
    act(() => deviceListeners.forEach((listener) => listener()));
    expect(isDark()).toBe(true);
  });

  it("takes up a choice made in another tab", () => {
    const card = render();
    localStorage.setItem(APPEARANCE_KEY, "dark");
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: APPEARANCE_KEY, newValue: "dark" }));
    });
    expect(isDark()).toBe(true);
    expect(card.chosen()).toEqual(["Dark"]);
  });

  it("still applies the choice this visit when the browser blocks storage", () => {
    const card = render();
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = () => {
      throw new Error("storage is blocked");
    };
    try {
      card.choose("Dark");
    } finally {
      Storage.prototype.setItem = setItem;
    }
    expect(isDark()).toBe(true);
    expect(card.chosen()).toEqual(["Dark"]);
    card.choose("System");
  });
});
