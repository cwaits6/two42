import { useRef, useState } from "react";

import { backend } from "@/services";
import { failureMessage } from "@/shared/errorCopy";
import { shareTempFile } from "@/ui/shareTempFile";

import { showDialog } from "./dialog";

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
        showDialog(file.message);
        return;
      }
      if (!(await shareMembersFile(file.fileName, file.csv))) showDialog(failureMessage(ACTION));
    } catch {
      showDialog(failureMessage(ACTION, "network"));
    } finally {
      running.current = false;
      setExporting(false);
    }
  }

  return { exporting, run };
}
