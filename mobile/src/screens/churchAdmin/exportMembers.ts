import { useRef, useState } from "react";
import { Alert } from "react-native";

import { backend } from "@/services";
import { failureMessage } from "@/shared/errorCopy";
import { shareTempFile } from "@/ui/shareTempFile";

const ACTION = "export the members";

/** The church's members file in the share sheet, removed from the phone once the sheet closes. */
export function shareMembersFile(fileName: string, csv: string): Promise<boolean> {
  return shareTempFile(
    { folder: "members-export", name: fileName, contents: csv },
    { route: "/profile/admin/members", step: "export", what: "Members file" },
  );
}

/** Export members: one export at a time, however fast the button is tapped. */
export function useExportMembers() {
  const [exporting, setExporting] = useState(false);
  const running = useRef(false);

  async function run() {
    if (running.current) return;
    running.current = true;
    setExporting(true);
    try {
      const file = await backend.exportMembers();
      if (!file.ok) {
        Alert.alert(file.message);
        return;
      }
      if (!(await shareMembersFile(file.fileName, file.csv))) Alert.alert(failureMessage(ACTION));
    } catch {
      Alert.alert(failureMessage(ACTION, "network"));
    } finally {
      running.current = false;
      setExporting(false);
    }
  }

  return { exporting, run };
}
