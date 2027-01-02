
import type { WriteResult } from "@/data/backend";
import type { UserRole } from "@/data/types";
import { failureMessage } from "@/shared/errorCopy";
import { ROLE_OPTIONS, roleChangeCopy } from "@/shared/memberRoles";
import { showActionSheet } from "@/ui/actionSheet";

import { showDialog } from "./dialog";

/** Asks with the web's words before a role is saved, then saves it; one mis-tap must not change anyone's access. */
export function confirmRoleChange(
  member: { name: string; role: UserRole },
  to: UserRole,
  save: () => Promise<WriteResult>,
  done: (result: WriteResult) => void,
) {
  const copy = roleChangeCopy(member.name, member.role, to);
  showDialog(copy.title, copy.description, [
    { text: "Cancel", style: "cancel" },
    {
      text: copy.confirmLabel,
      style: to === "admin" || to === "member" ? "default" : "destructive",
      onPress: () => {
        save()
          .catch((): WriteResult => ({ ok: false, message: failureMessage("change this role", "network") }))
          .then(done);
      },
    },
  ]);
}

/** The role choice: Member or Church admin, in a native menu. */
export function chooseRole(name: string, current: UserRole, chosen: (role: UserRole) => void) {
  showActionSheet(
    {
      title: name,
      message: current === "pending" ? "Choose a role" : undefined,
      options: [...ROLE_OPTIONS.map((o) => o.label), "Cancel"],
      cancelButtonIndex: ROLE_OPTIONS.length,
    },
    (index) => {
      const option = ROLE_OPTIONS[index];
      if (option && option.value !== current) chosen(option.value);
    },
  );
}
