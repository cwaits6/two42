import { AdminOnly } from "@/screens/churchAdmin/AdminOnly";
import { GroupForm } from "@/screens/groups/GroupForm";

/** Add group from Church admin's Groups: the church admin names the leader. */
export default function AdminAddGroup() {
  return (
    <AdminOnly>
      <GroupForm kind="create" />
    </AdminOnly>
  );
}
