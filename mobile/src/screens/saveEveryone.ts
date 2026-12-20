import { useRef } from "react";
import { Alert } from "react-native";

import { backend } from "@/services";
import { failureMessage } from "@/shared/errorCopy";
import { shareTempFile } from "@/ui/shareTempFile";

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
        Alert.alert(file.message);
        return;
      }
      const shared = await shareTempFile(
        { folder: "group-contacts", name: file.fileName, contents: file.contents },
        { route: "/g/[groupId]/directory", step: "save_everyone", what: "Group contact file" },
      );
      if (!shared) Alert.alert(failureMessage("save everyone"));
    } catch {
      Alert.alert(failureMessage("save everyone", "network"));
    } finally {
      running.current = false;
    }
  }

  return () =>
    Alert.alert(SAVE_EVERYONE, DUPLICATE_NOTICE, [
      { text: "Cancel", style: "cancel" },
      { text: "Save contacts", onPress: () => void save() },
    ]);
}
