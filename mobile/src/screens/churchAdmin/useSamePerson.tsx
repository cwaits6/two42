import { useRef, useState } from "react";
import { Platform } from "react-native";

import { samePersonBody, samePersonTitle, type HouseholdListing } from "@/shared/samePerson";

import { showDialog } from "./dialog";
import { SamePersonSheet } from "./SamePersonSheet";

/** The listing they are, "different" for none of them, or null to save nothing. */
export type SamePersonAnswer = { listingId: string } | "different" | null;

export type SamePersonQuestion = {
  member: { first_name: string | null; preferred_name: string | null };
  householdName: string;
  matches: HouseholdListing[];
};

/** Asks whether the member going into a household is someone it already lists: an alert for one match, a sheet to pick from for more. */
export function useSamePerson() {
  const [question, setQuestion] = useState<(SamePersonQuestion & { asked: number }) | null>(null);
  const [open, setOpen] = useState(false);
  const answer = useRef<((given: SamePersonAnswer) => void) | null>(null);
  const given = useRef<SamePersonAnswer>(null);

  function settle() {
    answer.current?.(given.current);
    answer.current = null;
  }

  function ask(next: SamePersonQuestion): Promise<SamePersonAnswer> {
    return new Promise((resolve) => {
      const { member, householdName, matches } = next;
      if (matches.length === 1) {
        showDialog(
          samePersonTitle(member),
          samePersonBody(matches, householdName),
          [
            { text: "Same person", onPress: () => resolve({ listingId: matches[0].id }) },
            { text: "Different person", onPress: () => resolve("different") },
            { text: "Cancel", style: "cancel", onPress: () => resolve(null) },
          ],
          // Android's Back presses no button, and the form waits for an answer.
          { onDismiss: () => resolve(null) },
        );
        return;
      }
      answer.current = resolve;
      given.current = null;
      setQuestion((last) => ({ ...next, asked: (last?.asked ?? 0) + 1 }));
      setOpen(true);
    });
  }

  function choose(chosen: SamePersonAnswer) {
    given.current = chosen;
    setOpen(false);
    // iOS drops an alert shown while a modal is still closing, so the save, which ends in one, waits for onDismiss.
    if (Platform.OS !== "ios") settle();
  }

  const sheet = question ? (
    <SamePersonSheet key={question.asked} question={question} open={open} onAnswer={choose} onDismissed={settle} />
  ) : null;
  return { ask, sheet };
}
