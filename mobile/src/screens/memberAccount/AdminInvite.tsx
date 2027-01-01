import { memberAccountNotice } from "@/screens/churchAdmin/memberNotice";
import { displayName } from "@/shared/names";

import { AdminMemberForm } from "./AdminMemberForm";
import { INVITE_TITLE, InviteToTwo42 } from "./InviteToTwo42";

/** Invite to two42 from a member's page under Church admin. */
export function AdminInvite() {
  return (
    <AdminMemberForm title={INVITE_TITLE}>
      {({ groupId, member: { profile, email } }) => (
        <InviteToTwo42
          groupId={groupId}
          member={{ id: profile.id, name: displayName(profile), email: email ?? "" }}
          onSent={(notice) => memberAccountNotice.leave(profile.id, notice)}
        />
      )}
    </AdminMemberForm>
  );
}
