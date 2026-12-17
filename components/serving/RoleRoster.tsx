import { leadLine, peopleCount, ROSTER_PHOTOS } from "@/lib/serving/roster";
import { MemberAvatar, ShowAllMembers } from "./TeamMemberList";

export interface RosterMember {
  id: string;
  first_name: string | null;
  last_name: string | null;
  preferred_name: string | null;
  suffix?: string | null;
  avatar_url: string | null;
  is_leader: boolean;
}

interface RoleRosterProps {
  /** Team leads first. Unlisted profiles are already filtered out upstream by RLS. */
  members: RosterMember[];
  /**
   * Adds Show all, for a card that does not open the team's page. Never on a
   * card that is a link: a button cannot sit inside one.
   */
  showAll?: { teamName: string };
}

/**
 * Who is on a team, in one short line whatever its size: a few photos, the
 * count, and the team lead by name. Shown to every member, so they can see
 * (e.g.) who is on the prayer team. The count is of the list given, never a
 * separate read, so it cannot count someone the viewer may not see.
 */
export function RoleRoster({ members, showAll }: RoleRosterProps) {
  if (members.length === 0) {
    return <p className="text-base text-muted-foreground">No one is on this team yet.</p>;
  }
  const leads = leadLine(members);
  return (
    <div>
      <div className="flex items-center gap-3">
        <div className="flex shrink-0 -space-x-1.5" aria-hidden="true">
          {members.slice(0, ROSTER_PHOTOS).map((m) => (
            <MemberAvatar key={m.id} member={m} className="ring-2 ring-card" />
          ))}
        </div>
        <p className="text-base text-foreground">{peopleCount(members.length)}</p>
      </div>
      {leads && <p className="mt-1 truncate text-base text-muted-foreground">{leads}</p>}
      {showAll && <ShowAllMembers members={members} teamName={showAll.teamName} />}
    </div>
  );
}
