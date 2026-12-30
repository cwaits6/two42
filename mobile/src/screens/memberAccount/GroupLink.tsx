import { memberChanged } from "@/screens/groupSettings/peopleChanges";
import { displayName } from "@/shared/names";

import { GroupMemberForm } from "./GroupMemberForm";
import { LINK_TITLE, LinkToAccount } from "./LinkToAccount";

/** Link to account from a group's Edit member, for a leader alone. */
export function GroupLink() {
  return (
    <GroupMemberForm title={LINK_TITLE} leaderOnly>
      {({ groupId, person, accounts }) => (
        <LinkToAccount
          groupId={groupId}
          member={{ id: person.id, name: displayName(person) }}
          accounts={accounts}
          onSent={(notice) => memberChanged(person.id, notice)}
        />
      )}
    </GroupMemberForm>
  );
}
