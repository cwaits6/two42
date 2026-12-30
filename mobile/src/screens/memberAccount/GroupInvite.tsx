import { memberChanged, rosterChanged } from "@/screens/groupSettings/peopleChanges";
import { displayName } from "@/shared/names";

import { GroupMemberForm } from "./GroupMemberForm";
import { INVITE_TITLE, InviteToTwo42 } from "./InviteToTwo42";

/** Invite to two42 from a group's Edit member. */
export function GroupInvite() {
  return (
    <GroupMemberForm title={INVITE_TITLE}>
      {({ groupId, person }) => (
        <InviteToTwo42
          groupId={groupId}
          member={{ id: person.id, name: displayName(person), email: person.email ?? "" }}
          onSent={(notice) => memberChanged(person.id, notice)}
          onRefused={rosterChanged}
        />
      )}
    </GroupMemberForm>
  );
}
