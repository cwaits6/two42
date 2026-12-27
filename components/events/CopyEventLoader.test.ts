// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EventCopySource } from "@/lib/events/copySource";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const refresh = vi.fn();
const shown = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("@/components/events/NewEventForm", () => ({
  NewEventForm: (props: { copy: EventCopySource & { photo: File | null } }) => {
    shown(props.copy);
    return createElement("p", null, `form ${props.copy.event.title}`);
  },
}));

const { CopyEventLoader } = await import("./CopyEventLoader");

const copyOf = (title: string, src: string | null) =>
  ({ event: { title }, cover: src ? { src, shape: "card", description: null } : null }) as unknown as EventCopySource;

let root: Root;
let container: HTMLElement;
const show = (copy: EventCopySource) =>
  act(async () => root.render(createElement(CopyEventLoader, { groupId: "g1", copy } as Parameters<typeof CopyEventLoader>[0])));

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  refresh.mockReset();
  shown.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("CopyEventLoader", () => {
  it("opens the form at once for an event with no photo", async () => {
    await show(copyOf("Supper", null));
    expect(container.textContent).toBe("form Supper");
    expect(shown.mock.lastCall![0].photo).toBeNull();
  });

  it("opens the form once it holds the photo itself", async () => {
    let answer: (response: Response) => void = () => {};
    vi.stubGlobal("fetch", vi.fn(() => new Promise((resolve) => (answer = resolve))));
    await show(copyOf("Supper", "https://signed/a"));
    expect(shown).not.toHaveBeenCalled();
    await act(async () => answer(new Response("photo")));
    const { photo } = shown.mock.lastCall![0];
    expect(photo).toMatchObject({ name: "cover.jpg", type: "image/jpeg", size: 5 });
  });

  it("shows no form without the photo, and Try again reads the page again", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 400 })));
    await show(copyOf("Supper", "https://signed/a"));
    expect(container.textContent).toContain("Couldn't load the event");
    expect(shown).not.toHaveBeenCalled();
    await act(async () => [...container.querySelectorAll("button")].find((b) => b.textContent === "Try again")!.click());
    expect(refresh).toHaveBeenCalled();
    vi.stubGlobal("fetch", vi.fn(async () => new Response("photo")));
    await show(copyOf("Supper", "https://signed/b"));
    expect(fetch).toHaveBeenCalledWith("https://signed/b");
    expect(container.textContent).toBe("form Supper");
  });

  it("keeps what the form started from when the page is read again", async () => {
    await show(copyOf("Supper", null));
    await show(copyOf("Picnic", null));
    expect(container.textContent).toBe("form Supper");
  });
});
