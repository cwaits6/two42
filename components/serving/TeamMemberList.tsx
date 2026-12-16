"use client";

import { useId, useState } from "react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { personInitials, personName } from "@/lib/serving/display";
import type { RosterMember } from "./RoleRoster";

export function MemberAvatar({ member, className }: { member: RosterMember; className?: string }) {
  return (
    <Avatar className={className}>
      {member.avatar_url && <AvatarImage src={member.avatar_url} alt="" />}
      <AvatarFallback className="bg-brand-warm text-xs font-semibold text-brand-primary-text">
        {personInitials(member)}
      </AvatarFallback>
    </Avatar>
  );
}

/** Everyone on a team, one person per row, read-only. */
export function TeamMemberList({ members, id }: { members: RosterMember[]; id?: string }) {
  return (
    <ul id={id} className="divide-y divide-border">
      {members.map((m) => (
        <li key={m.id} className="flex min-h-12 items-center gap-3 py-2 text-base">
          <MemberAvatar member={m} />
          <span className="min-w-0 flex-1 text-foreground">{personName(m)}</span>
          {m.is_leader && <span className="shrink-0 text-sm font-semibold text-brand-accent-text">Team lead</span>}
        </li>
      ))}
    </ul>
  );
}

/** Show all for a card that opens nothing: the full list, in place. */
export function ShowAllMembers({ members, teamName }: { members: RosterMember[]; teamName: string }) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  return (
    <div className="mt-2">
      <Button
        variant="outline"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-label={open ? `Show less of ${teamName}` : `Show all of ${teamName}`}
        onClick={() => setOpen((was) => !was)}
      >
        {open ? "Show less" : "Show all"}
      </Button>
      {open && <div className="mt-2"><TeamMemberList id={listId} members={members} /></div>}
    </div>
  );
}
