// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import type { AboutRead } from "./TeamAbout";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let error: { code: string } | null;
const rpc = vi.fn(async (fn: string, args: unknown) => {
  void fn;
  void args;
  return { error };
});
const refresh = vi.fn();
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ rpc }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const { TeamAbout } = await import("./TeamAbout");

let root: Root;
let container: HTMLElement;

beforeEach(() => {
  error = null;
  vi.clearAllMocks();
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
});

async function mount(read: Partial<AboutRead> = {}, canEdit = true) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root.render(createElement(TeamAbout, { teamId: "t1", read: { text: null, failed: false, ...read }, canEdit })));
}

const button = (label: string) => [...container.querySelectorAll("button")].find((b) => b.textContent === label);
const click = (label: string) => act(async () => button(label)!.click());
async function type(value: string) {
  const field = container.querySelector("textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("TeamAbout", () => {
  it("keeps paragraphs and links a web address, with nothing to edit for a reader", async () => {
    await mount({ text: "One.\n\nSee https://a.test/x." }, false);
    expect(container.querySelector("h2")?.textContent).toBe("About");
    const text = container.querySelector("p")!;
    expect(text.textContent).toBe("One.\n\nSee https://a.test/x.");
    expect(text.className).toContain("whitespace-pre-line");
    const link = text.querySelector("a")!;
    expect([link.href, link.target, link.rel]).toEqual(["https://a.test/x", "_blank", "noopener noreferrer"]);
    expect(container.querySelector("button")).toBeNull();
  });

  it("shows what was saved and no message", async () => {
    await mount({ text: "Old" });
    await click("Edit About");
    expect(container.querySelector("textarea")!.value).toBe("Old");
    await type(" New words. ");
    await click("Save");
    expect(rpc).toHaveBeenCalledWith("team_about_save", { _team_id: "t1", _about: " New words. " });
    expect(container.querySelector("textarea")).toBeNull();
    expect(container.querySelector("p")!.textContent).toBe("New words.");
    expect(refresh).toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("clears About", async () => {
    await mount({ text: "Old" });
    await click("Edit About");
    await type("");
    await click("Save");
    expect(rpc).toHaveBeenCalledWith("team_about_save", { _team_id: "t1", _about: "" });
    expect(container.querySelector("p")).toBeNull();
    expect(button("Edit About")).toBeDefined();
  });

  it("sends nothing over 5,000 characters", async () => {
    await mount();
    await click("Edit About");
    await type("a".repeat(5001));
    await click("Save");
    expect(rpc).not.toHaveBeenCalled();
    expect(container.textContent).toContain("About can be up to 5,000 characters.");
  });

  it("keeps the form and its words when the save fails, and Cancel drops them", async () => {
    error = { code: "57014" };
    await mount({ text: "Old" });
    await click("Edit About");
    await type("New");
    await click("Save");
    expect(toast.error).toHaveBeenCalledWith("Couldn't save About. Try again.");
    expect(container.querySelector("textarea")!.value).toBe("New");
    await click("Cancel");
    expect(container.querySelector("p")!.textContent).toBe("Old");
  });

  it("asks before a link takes someone away from words they typed", async () => {
    await mount({ text: "Old" });
    const link = document.body.appendChild(document.createElement("a"));
    link.href = "/elsewhere";
    await click("Edit About");
    await type("Half a sent");
    await act(async () => link.click());
    expect(document.querySelector('[role="dialog"], [role="alertdialog"]')!.textContent).toContain("Leave without saving?");
    expect(container.querySelector("textarea")!.value).toBe("Half a sent");
  });

  it("says it couldn't load, with an editor's button dimmed", async () => {
    await mount({ failed: true });
    expect(container.querySelector('[role="status"]')!.textContent).toBe("Couldn't load About. Try again.");
    expect(button("Edit About")!.disabled).toBe(true);
  });
});
