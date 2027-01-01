// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/lib/storage/upload", () => ({ mintSignedUrls: async (urls: (string | null)[]) => urls }));
const answers: Record<string, { data: unknown; error: { code: string } | null }> = {};
const rpc = vi.fn<(name: string, args?: unknown) => Promise<{ data: unknown; error: unknown }>>(async (name) => answers[name] ?? { data: null, error: null });
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ rpc }) }));

const { MemberFamilyCard } = await import("./MemberFamilyCard");

const names = (first: string) => ({ first_name: first, last_name: "Sample", preferred_name: null, suffix: null });
const row = (id: string, first: string, over = {}) => ({
  kind: "link",
  id,
  person_id: `p-${id}`,
  person_is: "parent",
  ...names(first),
  avatar_url: null,
  gender: null,
  has_login: true,
  ...over,
});

let root: Root;
const text = () => document.body.textContent!;
const button = (name: string) =>
  [...document.querySelectorAll("button")].findLast((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
async function click(name: string) {
  const found = button(name);
  if (!found) throw new Error(`No button named ${name}`);
  await act(async () => found.click());
}
async function mount(rows: object[], canAct = true) {
  answers.admin_person_family = { data: rows, error: null };
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(createElement(MemberFamilyCard, { member: { id: "nob", ...names("Nob") }, canAct })));
}

beforeEach(() => {
  for (const name of Object.keys(answers)) delete answers[name];
  vi.clearAllMocks();
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the Family card in Edit member", () => {
  it("offers Remove only for a member with an account, or a pending one", async () => {
    await mount([row("1", "Pat")], false);
    expect(rpc).toHaveBeenCalledWith("admin_person_family", { _profile_id: "nob" });
    expect(button("Remove Pat Sample")).toBeDefined();
    expect(button("Add family")).toBeUndefined();
    expect(text()).not.toContain("Add a parent or a grown child");
  });

  it("asks before it removes a link, naming both people", async () => {
    await mount([row("1", "Pat")], false);
    await click("Remove Pat Sample");
    expect(text()).toContain("Remove this family link?");
    expect(text()).toContain("Nob Sample and Pat Sample no longer show as family. Neither is told.");
    answers.admin_person_family = { data: [], error: null };
    await click("Remove");
    expect(rpc).toHaveBeenCalledWith("family_link_remove", { _link_id: "1" });
    expect(text()).toContain("No family added.");
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("answers a request for a member without an account with the Requests page's words", async () => {
    await mount([row("1", "Dan", { kind: "got", person_is: "child" })]);
    expect(text()).toContain("Dan Sample says Nob is their parent.");
    await click("Decline Dan Sample's request");
    expect(text()).toContain("Dan Sample isn't told, and can't ask Nob again.");
    answers.family_link_decline = { data: null, error: { code: "XX000" } };
    await click("Decline request");
    expect(toast.error).toHaveBeenCalledWith("Couldn't decline the request. Try again.");
    await click("Cancel");
    answers.family_link_accept = { data: true, error: null };
    answers.admin_person_family = { data: [row("2", "Dan", { person_is: "child", gender: "male" })], error: null };
    await click("Accept Dan Sample's request");
    expect(toast.success).toHaveBeenCalledWith("Request accepted.");
    expect(text()).toContain("Son");
  });

  it("cancels a request that waits for the other person, and says when a save failed", async () => {
    await mount([row("1", "Dan", { kind: "sent" })]);
    expect(text()).toContain("Waiting for Dan to accept");
    answers.family_link_cancel = { data: null, error: { code: "XX000" } };
    await click("Cancel request to Dan Sample");
    expect(rpc).toHaveBeenCalledWith("family_link_cancel", { _request_id: "1" });
    expect(toast.error).toHaveBeenCalledWith("Couldn't save. Try again.");
  });

  it("adds one for the member, with choices that name them and no suggestions", async () => {
    vi.useFakeTimers();
    answers.admin_family_link_search = {
      data: [{ id: "dan", ...names("Dan"), avatar_url: null, has_login: true }],
      error: null,
    };
    await mount([]);
    await click("Add family");
    expect(text()).not.toContain("People with your last name");
    expect(rpc).not.toHaveBeenCalledWith("family_link_suggestions");
    const input = document.getElementById("family-person") as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "dan");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => void (await vi.advanceTimersByTimeAsync(300)));
    expect(rpc).toHaveBeenCalledWith("admin_family_link_search", { _profile_id: "nob", _query: "dan" });
    await click("DSDan Sample");
    expect(button("Parent of Nob")).toBeDefined();
    await click("Child of Nob");
    await click("Add family");
    expect(rpc).toHaveBeenCalledWith("admin_family_link_add", { _profile_id: "nob", _person_id: "dan", _asked_is: "child" });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });
});
