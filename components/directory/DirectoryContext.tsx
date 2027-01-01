"use client";

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { useGroupMemberships } from "@/components/groups/GroupProvider";
import {
  directoryScopeOptions,
  scopeFamilies,
  scopeMembers,
  scopeValue,
  type DirectoryScope,
  type GroupRosters,
  type ScopeOption,
} from "@/components/directory/scope";
import { useDirectoryData } from "@/components/directory/useDirectoryData";
import { useGroupDates, type GroupDatesStatus } from "@/components/directory/useGroupDates";
import { LiveDetailsProvider, useLiveDirectory } from "@/components/directory/LiveDetailsContext";
import { mergeDirectory } from "@/components/directory/mergeDirectory";
import { calendarDate } from "@/components/directory/utils";
import type { ActiveGroup } from "@/lib/groups/active";
import type { MemberDates } from "@/lib/directory/memberSince";
import { familyOf, type FamilyMemberLine } from "@/lib/family/links";
import type { DirectoryProfile, FamilyDirectoryFull } from "@/lib/types";

export interface DirectoryContextValue {
  scope: DirectoryScope;
  setScope: (scope: DirectoryScope) => void;
  options: ScopeOption[];
  showControl: boolean;
  /**
   * The people in the current scope. The ones who hid their details are rows of
   * a name and photo, for Members, Groups and links to a person.
   */
  members: DirectoryProfile[];
  /** `members` without them, for Households and Birthdays, which leave them out. */
  listedMembers: DirectoryProfile[];
  families: FamilyDirectoryFull[];
  /** Every profile and household the viewer may read, for deep links and panels. */
  profileMap: Record<string, DirectoryProfile>;
  listedProfileMap: Record<string, DirectoryProfile>;
  familyMap: Record<string, FamilyDirectoryFull>;
  /** A person's parents and children in other households whom the viewer may see, in any scope. */
  relativesOf: (personId: string) => FamilyMemberLine[];
  groupRosters: GroupRosters;
  groupsByProfile: Record<string, string[]>;
  /** Member since and Joined two42 by person, only while the scope is one group; empty otherwise. */
  groupDates: Record<string, MemberDates>;
  /** Whether `groupDates` is the scope's group as last read: a form that edits a date waits for "ready". */
  groupDatesStatus: GroupDatesStatus;
  reloadGroupDates: () => void;
  memberships: ActiveGroup[];
  activeGroupId: string | null;
  /** The group named in a saved contact's notes: the scope's group, none church-wide, else the page's. */
  contactGroupId: string | null;
  orgName: string;
  basePath: string;
  currentUserId: string;
  currentFamilyId: string | null;
  /** Local midnight of the church's calendar date, never the browser's. */
  today: Date;
  /** The same date as "YYYY-MM-DD". */
  todayDate: string;
  loading: boolean;
  error: boolean;
  reload: () => void;
}

const DirectoryContext = createContext<DirectoryContextValue | null>(null);

export interface DirectoryProviderProps {
  orgName: string;
  activeGroupId: string | null;
  orgVisible: boolean;
  basePath: string;
  currentUserId: string;
  currentFamilyId: string | null;
  /** The church's calendar date, "YYYY-MM-DD", read by the layout in the org's time zone. */
  today: string;
  /** Whether the church shows some details live from its records, which the directory then asks for once. */
  recordsLive: boolean;
  children: ReactNode;
}

/**
 * Loads the directory once for every tab under it and holds the scope, so
 * a scope chosen on Members is still in force on Birthdays. The provider
 * lives in the route layout, which persists across sibling pages.
 */
export function DirectoryProvider({
  orgName,
  activeGroupId,
  orgVisible,
  basePath,
  currentUserId,
  currentFamilyId,
  today,
  recordsLive,
  children,
}: DirectoryProviderProps) {
  const churchToday = useMemo(() => calendarDate(today), [today]);
  const memberships = useGroupMemberships();
  const membershipIds = useMemo(() => memberships.map((g) => g.id), [memberships]);
  const data = useDirectoryData(membershipIds);
  const live = useLiveDirectory(recordsLive);
  const merged = useMemo(
    () => mergeDirectory(data.members, data.hidden, data.families, live.controls?.live ?? null),
    [data.members, data.hidden, data.families, live.controls],
  );
  const listedProfileMap = useMemo(
    () => (merged.listed === data.members ? data.profileMap : Object.fromEntries(merged.listed.map((m) => [m.id, m]))),
    [merged.listed, data.members, data.profileMap],
  );
  const profileMap = useMemo(
    () => ({ ...listedProfileMap, ...Object.fromEntries(data.hidden.map((m) => [m.id, m])) }),
    [listedProfileMap, data.hidden],
  );
  const familyMap = useMemo(
    () => (merged.families === data.families ? data.familyMap : Object.fromEntries(merged.families.map((f) => [f.id, f]))),
    [merged.families, data.families, data.familyMap],
  );
  const { familyLinks } = data;
  const relativesOf = useCallback((personId: string) => familyOf(personId, familyLinks), [familyLinks]);
  const { reload: reloadData } = data;
  const { reload: reloadLive } = live;
  const reload = useCallback(() => {
    reloadData();
    reloadLive();
  }, [reloadData, reloadLive]);

  const { options, defaultScope, showControl } = useMemo(
    () => directoryScopeOptions({ memberships, activeGroupId, orgVisible, orgName }),
    [memberships, activeGroupId, orgVisible, orgName]
  );
  const [chosen, setScope] = useState<DirectoryScope | null>(null);
  // A chosen scope the option list no longer offers (memberships changed
  // under it) falls back to the default rather than showing an empty list.
  const scope =
    chosen && options.some((o) => o.value === scopeValue(chosen)) ? chosen : defaultScope;

  const members = useMemo(
    () => scopeMembers(merged.people, scope, data.groupRosters, membershipIds),
    [merged.people, scope, data.groupRosters, membershipIds]
  );
  const listedMembers = useMemo(() => members.filter((m) => !m.hidden), [members]);
  const groupDates = useGroupDates(scope.kind === "group" ? scope.groupId : null);
  const families = useMemo(
    () => scopeFamilies(merged.families, scope, data.groupRosters, membershipIds),
    [merged.families, scope, data.groupRosters, membershipIds]
  );

  const value: DirectoryContextValue = {
    scope,
    setScope,
    options,
    showControl,
    members,
    listedMembers,
    families,
    profileMap,
    listedProfileMap,
    familyMap,
    relativesOf,
    groupRosters: data.groupRosters,
    groupsByProfile: data.groupsByProfile,
    groupDates: groupDates.dates,
    groupDatesStatus: groupDates.status,
    reloadGroupDates: groupDates.reload,
    memberships,
    activeGroupId,
    contactGroupId: scope.kind === "group" ? scope.groupId : scope.kind === "org" ? null : activeGroupId,
    orgName,
    basePath,
    currentUserId,
    currentFamilyId,
    today: churchToday,
    todayDate: today,
    loading: data.loading,
    error: data.error,
    reload,
  };

  return (
    <DirectoryContext.Provider value={value}>
      <LiveDetailsProvider value={live.controls}>{children}</LiveDetailsProvider>
    </DirectoryContext.Provider>
  );
}

export function useDirectory(): DirectoryContextValue {
  const value = useContext(DirectoryContext);
  if (!value) throw new Error("useDirectory() must be used inside DirectoryProvider");
  return value;
}
