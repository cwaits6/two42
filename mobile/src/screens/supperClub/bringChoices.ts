import type { BringListSave } from "@/data/supperTypes";
import { BRING_OPTIONS, bringItem, suggestBringList } from "@/shared/bringList";

import type { BringGuest, BringListView } from "./supperPage";

export const OTHER = "other";
export const NOTHING = "nothing";

export const BRING_ITEMS = [
  ...BRING_OPTIONS.map((o) => ({ value: o as string, label: o as string })),
  { value: OTHER, label: "Something else" },
  { value: NOTHING, label: "Nothing" },
];

export type Choice = { pick: string; text: string };
export type Choices = Record<string, Choice>;

export function choiceOf(item: string | null): Choice {
  if (!item) return { pick: NOTHING, text: "" };
  return (BRING_OPTIONS as readonly string[]).includes(item) ? { pick: item, text: "" } : { pick: OTHER, text: item };
}

export function itemOf(choice: Choice): string | null {
  if (choice.pick === NOTHING) return null;
  return choice.pick === OTHER ? bringItem(choice.text) : choice.pick;
}

/** `next` laid over the choice the guest's row shows: what the host set here, or else the stored item. */
export function withChoice(choices: Choices, guest: BringGuest, next: Partial<Choice>): Choices {
  return { ...choices, [guest.partyId]: { ...(choices[guest.partyId] ?? choiceOf(guest.item)), ...next } };
}

export function suggestedChoices(list: Pick<BringListView, "guests" | "earlier" | "supperIndex">): Choices {
  const suggested = suggestBringList({
    guestPartyIds: list.guests.map((g) => g.partyId),
    earlier: list.earlier,
    supperIndex: list.supperIndex,
  });
  return Object.fromEntries(list.guests.map((g) => [g.partyId, choiceOf(suggested[g.partyId] ?? null)]));
}

/** True while a guest has Something else chosen and nothing that can be stored typed. */
export function choicesInvalid(guests: BringGuest[], choices: Choices): boolean {
  return guests.some((g) => choices[g.partyId]?.pick === OTHER && !bringItem(choices[g.partyId].text));
}

/** Only the rows that changed: what to store and whose item to clear. */
export function bringListSave(list: Pick<BringListView, "supper" | "guests">, choices: Choices): BringListSave {
  // A guest the host has not set here has no choice; they keep their item.
  const choice = (g: BringGuest) => choices[g.partyId] ?? choiceOf(g.item);
  const changed = list.guests.filter((g) => itemOf(choice(g)) !== g.item);
  const { id, rotationId, groupId, tableId } = list.supper;
  return {
    supper: { id, rotationId, groupId, tableId },
    items: changed.flatMap((g) => {
      const item = itemOf(choice(g));
      return item ? [{ partyId: g.partyId, item }] : [];
    }),
    cleared: changed.filter((g) => itemOf(choice(g)) === null).map((g) => g.partyId),
  };
}
