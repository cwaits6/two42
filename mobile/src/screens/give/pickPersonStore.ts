import type { FundMember } from "@/data/fundWrites";
import { createStore } from "@/shared/store";

/** What the fund form hands its people picker: the title, who to offer, the current choice, and where the choice goes. */
export type PersonPick = {
  title: string;
  members: FundMember[];
  /** Offers Nobody first, for the second person. */
  nobody: boolean;
  chosen: string | null;
  choose: (id: string | null) => void;
};

const store = createStore<PersonPick | null>(null);

export const personPicker = { get: store.get, set: store.set, subscribe: store.subscribe };

/** The members whose name holds every word typed, in the order given. */
export function matchingMembers(members: FundMember[], query: string): FundMember[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return members.filter((m) => words.every((word) => m.name.toLowerCase().includes(word)));
}
