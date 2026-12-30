// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FamilyRow } from "@/lib/family/links";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/lib/analytics/recordUsage", () => ({ recordUsage: async () => {} }));
vi.mock("@/lib/storage/upload", () => ({ mintSignedUrls: async (urls: (string | null)[]) => urls }));
type Answer = { data: unknown; error: { code: string } | null };
const answers: Record<string, Answer | Promise<Answer>> = {};
const rpc = vi.fn<(name: string, args?: unknown) => Promise<{ data: unknown; error: unknown }>>(async (name) => answers[name] ?? { data: null, error: null });
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ rpc }) }));

const { FamilyCard } = await import("./FamilyCard");

const row = (id: string, first: string, over: Partial<FamilyRow> = {}): FamilyRow => ({
  kind: "link",
  id,
  person_id: `p-${id}`,
  person_is: "parent",
  first_name: first,
  last_name: "Sample",
  preferred_name: null,
  suffix: null,
  avatar_url: null,
  gender: null,
  has_login: true,
  person_hidden: false,
  viewer_hidden: false,
  ...over,
});
const candidate = (first: string, refusal: string | null = null) => ({
  id: `c-${first}`,
  first_name: first,
  last_name: "Sample",
  preferred_name: null,
  suffix: null,
  avatar_url: null,
  has_login: true,
  refusal,
});
const ok = (data: unknown): Answer => ({ data, error: null });
const failed: Answer = { data: null, error: { code: "XX000" } };

let root: Root;
const text = () => document.body.textContent!;
const dialog = () => document.querySelector('[role="dialog"]');
const items = () => [...document.querySelectorAll('ul[aria-label="Family"] > li')].map((li) => li.textContent);
const button = (name: string) =>
  [...document.querySelectorAll("button")].findLast((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
async function click(name: string) {
  const found = button(name);
  if (!found) throw new Error(`No button named ${name}`);
  await act(async () => found.click());
}
const show = (hidden: boolean) => act(async () => root.render(createElement(FamilyCard, { hidden })));
async function mount(rows: FamilyRow[] | Answer = []) {
  answers.my_family = Array.isArray(rows) ? ok(rows) : rows;
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await show(false);
}
const input = () => document.getElementById("family-person") as HTMLInputElement | null;
async function type(value: string) {
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    setValue.call(input(), value);
    input()!.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(300)));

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

describe("the Family card on My profile", () => {
  it("lists requests got, then links with parents first, then requests sent", async () => {
    await mount([
      row("1", "Sue", { kind: "sent" }),
      row("2", "Kim", { person_is: "child", gender: "female" }),
      row("3", "Pat"),
      row("4", "Gus", { kind: "got", person_is: "child" }),
      row("5", "Nob", { kind: "sent", has_login: false }),
    ]);
    expect(items()).toEqual([
      "GSGus Sample says you are their parent.AcceptDecline",
      "PSPat SampleParentRemove",
      "KSKim SampleDaughterRemove",
      "SSSue SampleWaiting for Sue to acceptCancel request",
      "NSNob SampleWaiting for a church admin to accept for NobCancel request",
    ]);
  });

  it("says there is no one yet, or that the links couldn't be read", async () => {
    await mount([]);
    expect(text()).toContain("No family added.");
    await act(async () => root.unmount());
    await mount(failed);
    expect(text()).toContain("Couldn't load the family links.");
    expect(text()).not.toContain("No family added.");
  });

  it("says who is hidden on a link's row and never on a request's", async () => {
    const other = "Hidden from the directory. Other people don't see this.";
    const own = "You're hidden from the directory. Other people don't see this.";
    await mount([row("1", "Pat", { person_hidden: true }), row("2", "Sue", { kind: "sent", person_hidden: true })]);
    expect(text().split(other)).toHaveLength(2);
    await act(async () => root.unmount());
    document.body.innerHTML = "";
    await mount([row("1", "Pat", { viewer_hidden: true }), row("2", "Sue", { kind: "sent", viewer_hidden: true })]);
    expect(text().split(own)).toHaveLength(2);
  });

  it("reads the rows again once the person saves that they hide, or no longer do", async () => {
    const own = "You're hidden from the directory. Other people don't see this.";
    await mount([row("1", "Pat")]);
    expect(text()).not.toContain(own);
    answers.my_family = ok([row("1", "Pat", { viewer_hidden: true })]);
    await show(true);
    expect(text()).toContain(own);
    answers.my_family = ok([row("1", "Pat")]);
    await show(false);
    expect(text()).not.toContain(own);
  });

  it("accepts and cancels at once, with no message: the list is read again", async () => {
    await mount([row("4", "Gus", { kind: "got", person_is: "child" }), row("1", "Sue", { kind: "sent" })]);
    answers.family_link_accept = ok(true);
    answers.my_family = ok([row("9", "Gus", { person_is: "child" }), row("1", "Sue", { kind: "sent" })]);
    await click("Accept Gus Sample's request");
    expect(rpc).toHaveBeenCalledWith("family_link_accept", { _request_id: "4" });
    expect(items()[0]).toBe("GSGus SampleChildRemove");
    answers.my_family = ok([]);
    await click("Cancel request to Sue Sample");
    expect(rpc).toHaveBeenCalledWith("family_link_cancel", { _request_id: "1" });
    expect(text()).toContain("No family added.");
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("says an accept didn't save when the request is gone, and reads the list again", async () => {
    await mount([row("4", "Gus", { kind: "got" })]);
    answers.family_link_accept = ok(false);
    answers.my_family = ok([]);
    await click("Accept Gus Sample's request");
    expect(toast.error).toHaveBeenCalledWith("Couldn't save. Try again.");
    expect(text()).toContain("No family added.");
  });

  it("asks before a decline, as a destructive action, and Cancel leaves the request", async () => {
    await mount([row("4", "Gus", { kind: "got" })]);
    await click("Decline Gus Sample's request");
    expect(dialog()?.textContent).toContain("Decline Gus Sample's request?");
    expect(dialog()?.textContent).toContain(
      "They aren't told, and they can't ask you again. You can still add them later.",
    );
    expect(button("Decline")!.className).toContain("destructive");
    await click("Cancel");
    expect(rpc).not.toHaveBeenCalledWith("family_link_decline", expect.anything());
    expect(items()).toHaveLength(1);

    answers.family_link_decline = ok(false);
    answers.my_family = ok([]);
    await click("Decline Gus Sample's request");
    await click("Decline");
    expect(rpc).toHaveBeenCalledWith("family_link_decline", { _request_id: "4" });
    // Nothing was left to decline, which is as good as declined.
    expect(toast.error).not.toHaveBeenCalled();
    expect(text()).toContain("No family added.");
  });

  it("asks before a removal, and keeps the question open when it fails", async () => {
    await mount([row("3", "Pat")]);
    await click("Remove Pat Sample");
    expect(dialog()?.textContent).toContain("Remove Pat Sample from your family?");
    expect(dialog()?.textContent).toContain(
      "Pat no longer shows as your parent, and you no longer show as theirs. Pat isn't told.",
    );
    answers.family_link_remove = failed;
    await click("Remove");
    expect(toast.error).toHaveBeenCalledWith("Couldn't save. Try again.");
    expect(dialog()?.textContent).toContain("Remove Pat Sample from your family?");
    answers.family_link_remove = ok(null);
    answers.my_family = ok([]);
    await click("Remove");
    expect(rpc).toHaveBeenLastCalledWith("my_family");
    expect(text()).toContain("No family added.");
  });
});

describe("Add family", () => {
  const send = () => button("Send request") as HTMLButtonElement;
  const rowsUnder = (label: string) =>
    [...(document.querySelector(`ul[aria-label="${label}"]`)?.querySelectorAll("button") ?? [])].map((b) => b.textContent);

  it("suggests people before anything is typed, and one tap chooses", async () => {
    answers.family_link_suggestions = ok([candidate("Ann"), candidate("Bob")]);
    await mount();
    await click("Add family");
    expect(dialog()?.textContent).toContain("People with your last name");
    expect(rowsUnder("People with your last name")).toEqual(["ASAnn Sample", "BSBob Sample"]);
    expect(send().disabled).toBe(true);

    await click("ASAnn Sample");
    expect(input()).toBeNull();
    expect(dialog()?.textContent).not.toContain("People with your last name");
    expect(document.querySelectorAll('[role="dialog"] [aria-pressed="true"]')).toHaveLength(0);
    expect(send().disabled).toBe(true);
    await click("My parent");
    answers.my_family = ok([row("1", "Ann", { kind: "sent" })]);
    await click("Send request");
    expect(rpc).toHaveBeenCalledWith("family_link_ask", { _person_id: "c-Ann", _asked_is: "parent" });
    expect(dialog()).toBeNull();
    expect(items()).toEqual(["ASAnn SampleWaiting for Ann to acceptCancel request"]);
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("goes back to the field with Change", async () => {
    answers.family_link_suggestions = ok([candidate("Ann")]);
    await mount();
    await click("Add family");
    await click("ASAnn Sample");
    await click("Change");
    expect(document.activeElement).toBe(input());
  });

  it.each([
    ["nobody to suggest", ok([])],
    ["suggestions that don't load", failed],
    ["suggestions still loading", new Promise<Answer>(() => {})],
  ])("shows no heading with %s, and the person can type", async (_what, suggestions) => {
    answers.family_link_suggestions = suggestions;
    await mount();
    await click("Add family");
    expect(dialog()?.textContent).not.toContain("People with your last name");
    expect(dialog()?.textContent).not.toContain("Couldn't");
    expect(input()!.disabled).toBe(false);
    expect(input()!.placeholder).toBe("");
  });

  it("replaces the suggestions with what a search finds, from two letters", async () => {
    vi.useFakeTimers();
    answers.family_link_suggestions = ok([candidate("Ann")]);
    answers.family_link_search = ok([candidate("Cy")]);
    await mount();
    await click("Add family");
    await type("c");
    await settle();
    expect(dialog()?.textContent).not.toContain("People with your last name");
    expect(dialog()?.textContent).not.toContain("No one matches that name.");
    expect(rpc).not.toHaveBeenCalledWith("family_link_search", expect.anything());
    await type("cy");
    expect(dialog()?.textContent).toContain("Searching…");
    await settle();
    expect(rpc).toHaveBeenCalledWith("family_link_search", { _query: "cy" });
    expect(rowsUnder("People found")).toEqual(["CSCy Sample"]);
  });

  it("says when no one matches, and when the search failed", async () => {
    vi.useFakeTimers();
    answers.family_link_search = ok([]);
    await mount();
    await click("Add family");
    await type("zz");
    await settle();
    expect(dialog()?.textContent).toContain("No one matches that name.");
    answers.family_link_search = failed;
    await type("zzz");
    await settle();
    expect(dialog()?.textContent).toContain("Couldn't load the search.");
    expect(dialog()?.textContent).not.toContain("No one matches that name.");
  });

  it.each([
    ["family", "Ann is already in your family."],
    ["household", "Ann is in your household."],
    ["asked", "You already asked Ann."],
    ["blocked", "You blocked Ann. Unblock them to ask."],
  ])("lists someone who can't be asked (%s), and says why once chosen", async (refusal, message) => {
    vi.useFakeTimers();
    answers.family_link_search = ok([candidate("Ann", refusal)]);
    await mount();
    await click("Add family");
    await type("an");
    await settle();
    expect(dialog()?.textContent).not.toContain(message);
    await click("ASAnn Sample");
    await click("My child");
    expect(dialog()?.textContent).toContain(message);
    expect(send().disabled).toBe(true);
  });

  it("keeps the dialog open with the reason when the server refuses", async () => {
    answers.family_link_suggestions = ok([candidate("Ann")]);
    await mount();
    await click("Add family");
    await click("ASAnn Sample");
    await click("My parent");
    answers.family_link_ask = { data: null, error: { code: "FL004" } };
    await click("Send request");
    expect(dialog()?.textContent).toContain("You already asked Ann.");
    answers.family_link_ask = failed;
    await click("Send request");
    expect(dialog()?.textContent).toContain("Couldn't send the request. Try again.");
  });
});
