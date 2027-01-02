import { useRef } from "react";

import { backend } from "@/services";
import { failureMessage } from "@/shared/errorCopy";
import { alertWords } from "@/ui/alertWords";
import { shareTempFile } from "@/ui/shareTempFile";

import { showDialog } from "./churchAdmin/dialog";
import { showMessage } from "./showMessage";

export const SAVE_EVERYONE = "Save everyone to my contacts";
export const DUPLICATE_NOTICE =
  "People already in your contacts will be added again. Your Contacts app can find and merge duplicates.";

/**
 * Save everyone: the duplicate notice, then the group's contact file in the share sheet, where
 * Contacts offers to add them all. No contacts permission is asked and the address book is never read.
 */
export function useSaveEveryone(groupId: string) {
  const running = useRef(false);

  async function save() {
    if (running.current) return;
    running.current = true;
    try {
      const file = await backend.groupContactsFile(groupId);
      if (!file.ok) {
        showMessage(file.message);
        return;
      }
      const shared = await shareTempFile(
        { folder: "group-contacts", name: file.fileName, contents: file.contents },
        { route: "/g/[groupId]/directory", step: "save_everyone", what: "Group contact file" },
      );
      if (!shared) showMessage(failureMessage("save everyone"));
    } catch {
      showMessage(failureMessage("save everyone", "network"));
    } finally {
      running.current = false;
    }
  }

  return () =>
    showDialog(...alertWords(SAVE_EVERYONE, DUPLICATE_NOTICE, "two42"), [
      { text: "Cancel", style: "cancel" },
      { text: "Save contacts", onPress: () => void save() },
    ]);
}
