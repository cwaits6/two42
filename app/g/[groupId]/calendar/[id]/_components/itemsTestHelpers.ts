// Fixtures for the "What's needed" components, a stand-in for the Supabase
// client their writes go through, and reads of the page that reach a dialog,
// which is drawn outside the component's own container. Test code only.
import { act } from "react";
import type { EventItem, EventItemList, ItemHousehold, ItemSignUp } from "@/lib/events/items";

export type RpcResult = { data: unknown; error: { code?: string; details?: string } | null };

export const saved = (data: unknown = null): RpcResult => ({ data, error: null });
export const refused = (code: string, details?: string): RpcResult => ({ data: null, error: { code, details } });

/** Records each `rpc()` call and answers it with what was queued for that function, or as saved. */
export function stubItemsClient() {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  const queued: Record<string, RpcResult[]> = {};
  return {
    calls,
    answer(fn: string, result: RpcResult) {
      (queued[fn] ??= []).push(result);
    },
    client: {
      rpc: async (fn: string, args: Record<string, unknown>) => {
        calls.push({ fn, args });
        return queued[fn]?.shift() ?? saved();
      },
    },
  };
}

export const household = (over: Partial<ItemHousehold> = {}): ItemHousehold => ({
  id: "f1",
  name: "Smith Family",
  is_shared_name: false,
  adults: ["Robert", "Margaret"],
  signer: "Robert",
  ...over,
});

export const item = (over: Partial<EventItem> = {}): EventItem => ({
  id: "i1",
  name: "Main dish",
  needed: 2,
  taken: 0,
  is_every_date: false,
  is_own_date: false,
  is_member_added: false,
  can_edit: false,
  ...over,
});

export const signUp = (over: Partial<ItemSignUp> = {}): ItemSignUp => ({
  id: "u1",
  item_id: "i1",
  profile_id: "p1",
  first_name: "Ruth",
  last_name: "Park",
  preferred_name: null,
  suffix: null,
  avatar_url: null,
  household: null,
  note: null,
  is_mine: false,
  is_ours: false,
  is_assigned: false,
  ...over,
});

export const householdSignUp = (over: Partial<ItemSignUp> = {}): ItemSignUp =>
  signUp({ id: "u2", profile_id: null, first_name: null, last_name: null, household: household(), ...over });

export const list = (over: Partial<EventItemList> = {}): EventItemList => ({
  can_change: true,
  is_host: false,
  repeats: false,
  members_add_items: false,
  sees_names: true,
  my_household: null,
  items: [item()],
  signups: [],
  ...over,
});

export const DATE = { eventId: "s1", date: "2031-11-02" };
export const DATE_LABEL = "Sunday, November 2, 2031";

const within = (scope?: Element | null): ParentNode => scope ?? document;

export const buttons = (scope?: Element | null) => Array.from(within(scope).querySelectorAll("button"));
export const labels = (scope?: Element | null) =>
  buttons(scope).map((b) => b.textContent?.trim() ?? "").filter((label) => label !== "Close");

export function button(label: string, scope?: Element | null): HTMLButtonElement {
  const found = buttons(scope).find((b) => b.textContent?.trim() === label);
  if (!found) throw new Error(`No button "${label}" among ${labels(scope).join(", ")}`);
  return found;
}

export const click = (label: string, scope?: Element | null) => act(async () => button(label, scope).click());

export const dialog = () => document.querySelector('[role="dialog"]');
export const text = () => document.body.textContent ?? "";
export const alerts = () =>
  Array.from(document.querySelectorAll('[role="alert"]')).map((el) => el.textContent ?? "").filter(Boolean);

const labelOf = (field: HTMLElement) => document.querySelector(`label[for="${field.id}"]`)?.textContent ?? "";
const fields = () => Array.from(document.querySelectorAll<HTMLInputElement>("input")).filter((f) => f.id && labelOf(f));

/** What each field holds, by its label. */
export const fieldValues = () => Object.fromEntries(fields().map((f) => [labelOf(f), f.value]));

export function field(label: string): HTMLInputElement {
  const found = fields().find((f) => labelOf(f) === label);
  if (!found) throw new Error(`No field labelled "${label}"`);
  return found;
}

export async function type(label: string, value: string) {
  const input = field(label);
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  await act(async () => {
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

const radios = () => Array.from(document.querySelectorAll<HTMLInputElement>('input[type="radio"]'));
const radioLabel = (radio: HTMLInputElement) => radio.closest("label")?.textContent ?? "";

/** The question a choice asks, or null when there is none. */
export const choiceLabel = () => {
  const group = document.querySelector('[role="radiogroup"]');
  const id = group?.getAttribute("aria-labelledby");
  return id ? (document.getElementById(id)?.textContent ?? null) : null;
};
export const options = () => radios().map(radioLabel);
export const chosen = () => radios().filter((r) => r.checked).map(radioLabel);

export async function choose(label: string) {
  const radio = radios().find((r) => radioLabel(r) === label);
  if (!radio) throw new Error(`No option "${label}" among ${options().join(", ")}`);
  await act(async () => radio.click());
}

/** The list item or group with this accessible name. */
export function named(name: string, role: "li" | '[role="radiogroup"]' = "li"): Element {
  const found = Array.from(document.querySelectorAll(`${role}[aria-labelledby]`)).find(
    (el) => document.getElementById(el.getAttribute("aria-labelledby")!)?.textContent === name,
  );
  if (!found) throw new Error(`Nothing named "${name}"`);
  return found;
}
