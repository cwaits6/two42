import { useEffect, useRef } from "react";

import { EMPTY_FILTER, isEmptyFilter } from "@/shared/rosterFilter";
import { useStore } from "@/shared/store";

import { directoryFilter, filterFor } from "./directoryFilter";
import { rosterKnows } from "./directoryList";
import { useGroupRoster } from "./useGroupRoster";

/** One group's teams and labels with the Filter sheet's choice of them; no filter for a scope that joins several groups. */
export function useRosterFilter(groupId: string | null) {
  const chosenFilter = useStore(directoryFilter);
  const roster = useGroupRoster(groupId);
  const chosen = filterFor(chosenFilter, groupId);
  // The Filter sheet reads teams and labels for itself, so it can offer one this screen's read hasn't seen.
  const refreshRoster = roster.refresh;
  const filterSeen = useRef(chosenFilter);
  useEffect(() => {
    if (filterSeen.current === chosenFilter) return;
    filterSeen.current = chosenFilter;
    if (!isEmptyFilter(chosen)) refreshRoster();
    // Only a new choice reads the roster again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chosenFilter]);
  return {
    roster,
    filter: roster.roster ? chosen : EMPTY_FILTER,
    // A chosen filter cannot be applied until the roster that knows it is read, and the list would pass for its result.
    awaitingRoster:
      !isEmptyFilter(chosen) && (roster.loading || (roster.refreshing && !!roster.roster && !rosterKnows(roster.roster, chosen))),
  };
}
