import { useLocalSearchParams } from "expo-router";
import type { ReactNode } from "react";

import type { DirectoryPerson } from "@/data/types";
import { useGroup } from "@/member/GroupContext";
import { useMember } from "@/member/MemberContext";
import { managedGroup } from "@/screens/groupSettings/MemberMenu";
import { memberChanged, rosterChanged } from "@/screens/groupSettings/peopleChanges";
import { backend } from "@/services";
import { failureMessage } from "@/shared/errorCopy";
import type { LinkAccountCandidate } from "@/shared/linkToAccount";
import { OTHER_GROUPS } from "@/shared/memberAccountCopy";
import { displayName } from "@/shared/names";
import { useLoad } from "@/shared/useLoad";
import { Empty, Failed, Loading } from "@/ui/States";

import { FormFrame } from "./FormFrame";

type Loaded = {
  /** Null once the person has left the group or has an account. */
  person: DirectoryPerson | null;
  allowed: boolean;
  /** The people with an account whom the viewer can read, by name. */
  accounts: LinkAccountCandidate[];
};

const byName = (a: DirectoryPerson, b: DirectoryPerson) =>
  (a.last_name ?? "").localeCompare(b.last_name ?? "") || (a.first_name ?? "").localeCompare(b.first_name ?? "");

/** Loads the member a group's form is for and asks again whether the viewer may act; `leaderOnly` for Link to account. */
export function GroupMemberForm({
  title,
  leaderOnly = false,
  children,
}: {
  title: string;
  leaderOnly?: boolean;
  children: (loaded: { groupId: string; person: DirectoryPerson; accounts: LinkAccountCandidate[] }) => ReactNode;
}) {
  const { personId, group: groupId } = useLocalSearchParams<{ personId: string; group?: string }>();
  const { viewer } = useGroup();
  const { groups } = useMember();
  const managed = managedGroup(groups, groupId);
  const group = leaderOnly && !managed?.isLeader ? null : managed;
  const { state, reload } = useLoad<Loaded | null>(
    async () => {
      if (!group) return null;
      const [admin, directory, convertible] = await Promise.all([
        backend.memberAdmin(viewer, group.groupId),
        backend.directory(viewer, groups.map((g) => g.groupId)),
        backend.convertibleMembers(group.groupId),
      ]);
      const inGroup = admin.memberships.some((m) => m.profileId === personId) && admin.noAccount.includes(personId);
      return {
        person: (inGroup && directory.people.find((p) => p.id === personId)) || null,
        allowed: convertible.includes(personId),
        accounts: directory.people
          .filter((p) => p.has_login !== false && !admin.noAccount.includes(p.id))
          .sort(byName)
          .map((p) => ({ id: p.id, name: displayName(p) })),
      };
    },
    [group?.groupId, personId],
    "/g/[groupId]/directory",
  );

  const loaded = state.status === "ready" ? state.data : null;
  if (group && loaded?.person && loaded.allowed) return children({ groupId: group.groupId, person: loaded.person, accounts: loaded.accounts });
  return (
    <FormFrame title={title}>
      {!group ? <Empty message={failureMessage("open this page", 403)} /> : null}
      {group && state.status === "loading" ? <Loading rows={1} label="Loading this member" /> : null}
      {group && state.status === "failed" ? <Failed what="this member" reference={state.reference} onRetry={reload} /> : null}
      {group && loaded ? <Empty message={loaded.person ? OTHER_GROUPS : "This person isn’t in the group anymore."} /> : null}
    </FormFrame>
  );
}

/** Leaves the notice for the member's entry, which reads the group again. */
export function leaveInDirectory(notice: string) {
  memberChanged.leave(notice);
  rosterChanged();
}
