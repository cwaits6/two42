import { memberAccountNotice } from "@/screens/churchAdmin/memberNotice";
import { displayName } from "@/shared/names";

import { AdminMemberForm } from "./AdminMemberForm";
import { LINK_TITLE, LinkToAccount } from "./LinkToAccount";

/** Link to account from a member's page under Church admin. */
export function AdminLink() {
  return (
    <AdminMemberForm title={LINK_TITLE} withAccounts>
      {({ groupId, member: { profile }, accounts }) => (
        <LinkToAccount
          groupId={groupId}
          member={{ id: profile.id, name: displayName(profile) }}
          accounts={accounts}
          onSent={(notice) => memberAccountNotice.leave(profile.id, notice)}
        />
      )}
    </AdminMemberForm>
  );
}
