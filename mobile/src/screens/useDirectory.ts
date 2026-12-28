import { useEffect, useMemo, useRef, useState } from "react";
import { Alert } from "react-native";

import type { DirectoryHouseholdFull, DirectoryPerson, DirectoryRead } from "@/data/types";
import { useGroup } from "@/member/GroupContext";
import { useMember } from "@/member/MemberContext";
import { backend } from "@/services";
import type { HideableField, LiveDirectoryOn } from "@/shared/livePlan";
import { createStore, useStore } from "@/shared/store";
import { useKeptLoad } from "@/shared/useKeptLoad";

import { withHidden } from "./liveHidden";
import { mergeDirectory, type Directory } from "./mergeDirectory";
import { saveContact } from "./saveContact";

export type { Directory };

/** The live details around an entry, and the member's own switch to hide one or show it again. */
export interface LiveControls {
  live: LiveDirectoryOn;
  hide: (field: HideableField, hidden: boolean) => void;
  busy: boolean;
}

/**
 * The member's last change to a live detail, for every mounted directory view: on a narrow window the
 * list and the entry each hold their own copy, and the list must not go on showing a detail just hidden.
 */
const liveChanges = createStore<{ field: HideableField; hidden: boolean } | null>(null);

/**
 * Everyone RLS lets this member read in the church's directory, with the rosters of their groups, so the
 * "Show people from" choice can cut it the way the web does. The live details are read beside it and
 * never hold the list back.
 */
export function useDirectory(route: string) {
  const { viewer } = useGroup();
  const { groups } = useMember();
  const groupIds = groups.map((g) => g.groupId);
  const base = useKeptLoad<DirectoryRead>("directory", () => backend.directory(viewer, groupIds), [groupIds.join(",")], route);
  const liveLoad = useKeptLoad("liveDirectory", () => backend.liveDirectory(viewer), [viewer.orgId], route, {
    // Details read earlier stay while the church's records can't be reached; turned off, they go.
    merge: (shown, next) => (next.mode === "live" && next.unavailable && shown.mode === "live" && !shown.unavailable ? shown : next),
  });
  const [busy, setBusy] = useState(false);

  const answered = liveLoad.state.status === "ready" ? liveLoad.state.data : null;
  const live = answered?.mode === "live" ? answered : null;
  const read = base.state.status === "ready" ? base.state.data : null;
  const data = useMemo(() => read && mergeDirectory(read, live), [read, live]);

  const change = useStore(liveChanges);
  const seenChange = useRef(change);
  useEffect(() => {
    if (!change || seenChange.current === change) return;
    seenChange.current = change;
    // A refresh that fails keeps what is on screen, which would go on showing the detail just hidden.
    if (change.hidden) liveLoad.updateData((shown) => (shown.mode === "live" ? withHidden(shown, change.field) : shown));
    liveLoad.reread();
    // Only a new change reads the live details again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [change]);

  const controls: LiveControls | null = live
    ? {
        live,
        busy,
        hide: (field, hidden) => {
          setBusy(true);
          backend
            .setLiveHidden(field, hidden)
            .then((result) => {
              if (!result.ok) return Alert.alert(result.message);
              liveChanges.set({ field, hidden });
            })
            .finally(() => setBusy(false));
        },
      }
    : null;

  return {
    /** As useKeptLoad's, for a page about one entry: only a read of this opening can say it is missing. */
    confirmed: base.confirmed,
    stale: base.stale,
    state: data ? ({ status: "ready", data } as const) : (base.state as Exclude<typeof base.state, { status: "ready" }>),
    controls,
    refreshing: base.refreshing,
    refresh: () => {
      base.refresh();
      liveLoad.reread();
    },
    reread: () => {
      base.reread();
      liveLoad.reread();
    },
    reload: () => {
      base.reload();
      liveLoad.reload();
    },
  };
}

export function householdOf(directory: Pick<Directory, "households">, person: DirectoryPerson): DirectoryHouseholdFull | null {
  return directory.households.find((h) => h.id === person.family_id) ?? null;
}

/**
 * Saves a person from the directory to the phone's contacts, from `group`'s directory. Live details show
 * in the directory only, so the contact carries the person and household as two42 holds them.
 */
export function saveFromDirectory(
  directory: Pick<Directory, "held" | "orgName" | "rosters">,
  where: { group: { groupId: string; name: string } | null; timeZone: string },
) {
  return (shown: DirectoryPerson) => {
    const person = directory.held.people.find((p) => p.id === shown.id) ?? shown;
    const { group } = where;
    void saveContact(person, {
      household: householdOf(directory.held, person),
      // Only a group the person is in names where they are from.
      groupName: group && directory.rosters[group.groupId]?.has(person.id) ? group.name : null,
      churchName: directory.orgName,
      timeZone: where.timeZone,
      people: directory.held.people,
    });
  };
}
