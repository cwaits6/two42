import { useRef, useState } from "react";

import { ATTENDEE_LIST_ACTION } from "@/data/attendeeList";
import { backend } from "@/services";
import { failureMessage } from "@/shared/errorCopy";
import { Button } from "@/ui/Button";
import { showDialog } from "@/ui/dialog";
import { shareTempFile } from "@/ui/shareTempFile";

const WHERE = { route: "/g/[groupId]/calendar/[id]", step: "attendee_list", what: "Attendee list" };

/** One date's attendee list in the share sheet, for its hosts. `shareTempFile()` says when the phone's copy goes. */
export function DownloadAttendeeList({ groupId, eventId, date }: { groupId: string; eventId: string; date: string }) {
  const [making, setMaking] = useState(false);
  const running = useRef(false);

  async function download() {
    if (running.current) return;
    running.current = true;
    setMaking(true);
    try {
      const file = await backend.attendeeList(groupId, eventId, date);
      if (!file.ok) showDialog(file.message);
      else if (!(await shareTempFile({ folder: "attendee-list", name: file.fileName, contents: file.csv }, WHERE))) {
        showDialog(failureMessage(ATTENDEE_LIST_ACTION));
      }
    } catch {
      showDialog(failureMessage(ATTENDEE_LIST_ACTION, "network"));
    } finally {
      running.current = false;
      setMaking(false);
    }
  }

  return (
    <Button
      kind="secondary"
      label={making ? "Making the list…" : "Download attendee list"}
      disabled={making}
      onPress={() => void download()}
      testID="event-download-list"
    />
  );
}
