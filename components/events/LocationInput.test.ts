// @vitest-environment jsdom
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const suggestion = (id: string, main: string, secondary: string) => ({ id, text: `${main}, ${secondary}`, main, secondary });

const ADDRESSES: Record<string, string> = {
  cumming: "123 N Main St, Cumming, GA 30041, USA",
  dallas: "123 W Main St, Dallas, TX 75201, USA",
};

const fetchMock = vi.fn();
const fetchSuggestions = vi.fn();
const fetchAddress = vi.fn();
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const changes: string[] = [];
let LocationInput: typeof import("./LocationInput").LocationInput;
let mounted: { root: Root; container: HTMLElement } | null = null;

function Harness({ initial }: { initial: string }) {
  const [value, setValue] = useState(initial);
  return createElement(LocationInput, {
    id: "location",
    name: "location",
    value,
    onChange: (next: string) => {
      changes.push(next);
      setValue(next);
    },
  });
}

function mount(initial = "") {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(createElement(Harness, { initial })));
  mounted = { root, container };
  return container.querySelector("input") as HTMLInputElement;
}

function type(input: HTMLInputElement, text: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    setter.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function settle() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(300);
  });
}

function press(input: HTMLInputElement, key: string) {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
  act(() => {
    input.dispatchEvent(event);
  });
  return event;
}

const options = () => [...document.querySelectorAll('[role="option"]')];

beforeEach(async () => {
  // The lookups remember a server without a key until the page is loaded again.
  vi.resetModules();
  ({ LocationInput } = await import("./LocationInput"));
  vi.useFakeTimers();
  vi.spyOn(console, "log").mockImplementation(() => {});
  changes.length = 0;
  fetchSuggestions.mockReset();
  fetchSuggestions.mockResolvedValue({
    suggestions: [
      suggestion("cumming", "123 North Main Street", "Cumming, GA, USA"),
      suggestion("dallas", "123 West Main Street", "Dallas, TX, USA"),
    ],
  });
  fetchAddress.mockReset();
  fetchAddress.mockImplementation(async ({ id }: { id: string }) => ({ address: ADDRESSES[id] }));
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: string, init: { body: string }) => {
    if (url === "/api/locations/suggest") return json(await fetchSuggestions(JSON.parse(init.body)));
    if (url === "/api/locations/address") return json(await fetchAddress(JSON.parse(init.body)));
    throw new Error(`unexpected address ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  if (mounted) {
    act(() => mounted!.root.unmount());
    mounted.container.remove();
    mounted = null;
  }
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("LocationInput", () => {
  it("shows a saved location in the field", () => {
    expect(mount("Room 242").value).toBe("Room 242");
  });

  it("keeps typed text that nobody picked a suggestion for", async () => {
    const input = mount();
    type(input, "Room 242");
    await settle();
    expect(changes.at(-1)).toBe("Room 242");
    expect(input.value).toBe("Room 242");
  });

  it("lists suggestions and fills in the full address of the one picked", async () => {
    const input = mount();
    type(input, "123 Main");
    await settle();
    expect(options().map((o) => o.textContent)).toEqual([
      "123 North Main StreetCumming, GA, USA",
      "123 West Main StreetDallas, TX, USA",
    ]);

    await act(async () => {
      (options()[0] as HTMLElement).click();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(input.value).toBe("123 N Main St, Cumming, GA 30041, USA");
    expect(options()).toHaveLength(0);
  });

  it("asks for nothing until there are three characters", async () => {
    const input = mount();
    type(input, "12");
    await settle();
    expect(fetchSuggestions).not.toHaveBeenCalled();
  });

  it("asks once for a burst of typing", async () => {
    const input = mount();
    type(input, "123");
    type(input, "123 M");
    type(input, "123 Ma");
    await settle();
    expect(fetchSuggestions).toHaveBeenCalledTimes(1);
    expect(fetchSuggestions.mock.calls[0][0].input).toBe("123 Ma");
  });

  it("ignores suggestions that arrive after the text has changed", async () => {
    let answer!: (value: unknown) => void;
    fetchSuggestions.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const input = mount();
    type(input, "123 Main");
    await settle();
    type(input, "12");
    await act(async () => {
      answer({ suggestions: [suggestion("stale", "Stale", "Nowhere")] });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(options()).toHaveLength(0);
  });

  it("stays closed when the answer arrives after leaving the field", async () => {
    let answer!: (value: unknown) => void;
    fetchSuggestions.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const input = mount();
    type(input, "123 Main");
    await settle();
    act(() => input.dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
    await act(async () => {
      answer({ suggestions: [suggestion("late", "Late", "Nowhere")] });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(options()).toHaveLength(0);
  });

  it("still fills in the full address when the field loses focus right after a pick", async () => {
    const input = mount();
    type(input, "123 Main");
    await settle();
    await act(async () => {
      (options()[0] as HTMLElement).click();
      input.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(input.value).toBe("123 N Main St, Cumming, GA 30041, USA");
  });

  it("ends the session its suggestions used, and starts another for the next search", async () => {
    const input = mount();
    type(input, "123 Main");
    await settle();
    type(input, "123 Main S");
    await settle();
    await act(async () => {
      (options()[0] as HTMLElement).click();
      await vi.advanceTimersByTimeAsync(0);
    });
    const sessions = () => fetchSuggestions.mock.calls.map(([body]) => body.session);
    expect(new Set(sessions()).size).toBe(1);
    expect(fetchAddress.mock.calls).toEqual([[{ id: "cumming", session: sessions()[0] }]]);
    type(input, "456 Oak");
    await settle();
    expect(sessions()[2]).not.toBe(sessions()[0]);
  });

  it("keeps what was typed after a pick when the full address arrives late", async () => {
    let answer!: (value: unknown) => void;
    fetchAddress.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const input = mount();
    type(input, "123 Main");
    await settle();
    await act(async () => {
      (options()[0] as HTMLElement).click();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(fetchAddress).toHaveBeenCalledTimes(1);
    type(input, "Room 242");
    await act(async () => {
      answer({ address: ADDRESSES.cumming });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(input.value).toBe("Room 242");
    expect(changes.at(-1)).toBe("Room 242");
  });

  it("keeps the suggestion's own text when its full address can't be read", async () => {
    fetchAddress.mockResolvedValue({ address: null });
    const input = mount();
    type(input, "123 Main");
    await settle();
    await act(async () => {
      (options()[0] as HTMLElement).click();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(input.value).toBe("123 North Main Street, Cumming, GA, USA");
  });

  it("keeps the field usable when the lookup fails", async () => {
    fetchSuggestions.mockRejectedValue(new Error("offline"));
    const input = mount();
    type(input, "123 Main");
    await settle();
    expect(options()).toHaveLength(0);
    expect(input.value).toBe("123 Main");
  });

  it("is a plain text field, with no error, when the server has no Google key", async () => {
    fetchMock.mockImplementation(async () => json({ error: "Event locations are not set up.", code: "not_set_up" }, 503));
    const input = mount();
    type(input, "123 Main");
    await settle();
    type(input, "123 Main S");
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(options()).toHaveLength(0);
    expect(input.value).toBe("123 Main S");
    expect(console.log).not.toHaveBeenCalled();
  });

  it("keeps Google's line under the suggestions", async () => {
    const input = mount();
    type(input, "123 Main");
    await settle();
    expect(document.querySelector('[role="listbox"]')!.nextElementSibling!.textContent).toBe("Google Maps");
  });

  it("picks with the arrow keys and Enter", async () => {
    const input = mount();
    type(input, "123 Main");
    await settle();
    press(input, "ArrowDown");
    press(input, "ArrowDown");
    expect(input.getAttribute("aria-activedescendant")).toBe(options()[1].id);

    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(input.value).toBe("123 W Main St, Dallas, TX 75201, USA");
  });

  it("leaves Enter to submit the form when no suggestion is highlighted", async () => {
    const input = mount();
    type(input, "123 Main");
    await settle();
    expect(press(input, "Enter").defaultPrevented).toBe(false);
    expect(input.value).toBe("123 Main");
  });

  it("does not let Enter pick a highlighted suggestion once the text has changed", async () => {
    const input = mount();
    type(input, "123 Main");
    await settle();
    press(input, "ArrowDown");
    type(input, "123 Main S");
    expect(input.getAttribute("aria-activedescendant")).toBeNull();
    expect(press(input, "Enter").defaultPrevented).toBe(false);
    expect(input.value).toBe("123 Main S");
  });

  it("closes the list on Escape and keeps the typed text", async () => {
    const input = mount();
    type(input, "123 Main");
    await settle();
    press(input, "Escape");
    expect(options()).toHaveLength(0);
    expect(input.value).toBe("123 Main");
  });
});
