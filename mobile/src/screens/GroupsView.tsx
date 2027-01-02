import type { DirectoryPerson, DirectoryRead, GroupMembership } from "@/data/types";
import { useEffect, useRef, useState } from "react";

import { useGroup } from "@/member/GroupContext";
import { useMember } from "@/member/MemberContext";
import { joinedRow } from "@/screens/groups/joinAction";
import { showMessage } from "@/screens/showMessage";
import { backend } from "@/services";
import { discoveryRowSubtitle, joinRowState, memberCountLabel, type JoinRowState } from "@/shared/joining";
import { displayName, initials } from "@/shared/names";
import { useLoad } from "@/shared/useLoad";
import { useColors } from "@/theme/useColors";
import { Avatar } from "@/ui/Avatar";
import { Row, RowGroup } from "@/ui/Row";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

const STANDING: Record<JoinRowState, string> = {
  leads: "You lead this group",
  member: "You are a member",
  private: "Private · invite only",
  requested: "Request sent",
  join: "Join",
  request: "Request to join",
};

const ownStanding = (group: GroupMembership) => (group.isLeader ? STANDING.leads : STANDING.member);

/** The people of one of the member's groups that the directory lets them read, by last name. */
export function rosterPeople(directory: Pick<DirectoryRead, "people" | "rosters">, groupId: string): DirectoryPerson[] {
  const ids = directory.rosters[groupId];
  return directory.people
    .filter((p) => ids?.has(p.id))
    .sort((a, b) => (a.last_name ?? "").localeCompare(b.last_name ?? ""));
}

/**
 * The church's groups: the member's own first, each opening its roster, then the groups they may find, which
 * they join or ask to join here. Without that read the member's own groups still show, from their memberships.
 */
export function GroupsView({
  directory,
  memberships,
  refreshes,
  selected,
  onOpen,
}: {
  directory: DirectoryRead;
  memberships: GroupMembership[];
  /** Counts the directory's pulls to refresh, so this read refreshes with it. */
  refreshes: number;
  selected: string | null;
  onOpen: (groupId: string) => void;
}) {
  const colors = useColors();
  const { viewer, group } = useGroup();
  const { reload: reloadMemberships } = useMember();
  const { state, reload, refresh, updateData } = useLoad(
    () => backend.directoryGroups(viewer),
    [group.groupId],
    "/g/[groupId]/directory",
  );
  // A second tap while join_group() is answering would be refused as already joined.
  const [joining, setJoining] = useState<string | null>(null);
  const pulled = useRef(refreshes);
  useEffect(() => {
    if (pulled.current === refreshes) return;
    pulled.current = refreshes;
    refresh();
  }, [refreshes, refresh]);

  if (state.status === "loading") return <Loading label="Loading the groups" />;

  const own = (membership: GroupMembership, count: number) => (
    <Row
      key={membership.groupId}
      label={membership.name}
      detail={`${memberCountLabel(count)} · ${ownStanding(membership)}`}
      selected={selected === membership.groupId}
      onPress={() => onOpen(membership.groupId)}
    />
  );

  const rows =
    state.status === "ready"
      ? state.data.map((row) => {
          const mine = row.viewer_role ? memberships.find((g) => g.groupId === row.id) : undefined;
          if (mine) return own(mine, row.member_count);
          const standing = joinRowState(row);
          const joinable = (standing === "join" || standing === "request") && joining !== row.id;
          return (
            <Row
              key={row.id}
              label={row.name}
              detail={`${discoveryRowSubtitle(row)} · ${STANDING[standing]}`}
              // join_group() decides whether this joins or files a request. The memberships are read again
              // too: without the new one the row has no roster to open.
              onPress={
                joinable
                  ? () => {
                      setJoining(row.id);
                      void backend.joinGroup(row.id).then((joined) => {
                        if (joined.ok) updateData((rows) => rows.map((r) => (r.id === row.id ? joinedRow(r, joined.outcome) : r)));
                        else showMessage(joined.message);
                        setJoining(null);
                        refresh();
                        reloadMemberships();
                      });
                    }
                  : undefined
              }
              accessibilityHint={
                standing === "join" ? "Joins this group" : standing === "request" ? "Asks its leader to let you join" : undefined
              }
            />
          );
        })
      : memberships.map((g) => own(g, rosterPeople(directory, g.groupId).length));

  return (
    <>
      {rows.length === 0 ? (
        <Empty
          message={
            directory.discoveryOn && state.status === "ready"
              ? "You are not in a group yet. No groups are open to join yet."
              : "You are not in a group yet."
          }
        />
      ) : (
        <RowGroup>{rows}</RowGroup>
      )}
      {state.status === "failed" && directory.discoveryOn ? (
        <Failed what="groups to join" reference={state.reference} onRetry={reload} />
      ) : null}
      {rows.length > 0 && !directory.discoveryOn ? (
        <Text variant="callout" color={colors.muted}>
          {`${directory.orgName} does not list other groups here. To join one, ask its leader to add you.`}
        </Text>
      ) : null}
    </>
  );
}

/** Who is in one of the member's groups. */
export function GroupRoster({
  name,
  people,
  onOpenPerson,
}: {
  name: string;
  people: DirectoryPerson[];
  onOpenPerson: (person: DirectoryPerson) => void;
}) {
  const colors = useColors();
  return (
    <>
      <Text variant="title">{name}</Text>
      <Text variant="callout" color={colors.muted}>
        {memberCountLabel(people.length)}
      </Text>
      {people.length === 0 ? (
        <Empty message="No members in this group yet." />
      ) : (
        <RowGroup>
          {people.map((person) => (
            <Row
              key={person.id}
              label={displayName(person)}
              leading={<Avatar initials={initials(person)} size={40} />}
              onPress={() => onOpenPerson(person)}
            />
          ))}
        </RowGroup>
      )}
    </>
  );
}
