import { useRef, useState } from "react";
import { Alert, Platform } from "react-native";

import { ATTENDEE_LIST_ACTION } from "@/data/attendeeList";
import { backend } from "@/services";
import { failureMessage } from "@/shared/errorCopy";
import { Button } from "@/ui/Button";
import { shareTempFile } from "@/ui/shareTempFile";

const WHERE = { route: "/g/[groupId]/calendar/[id]", step: "attendee_list", what: "Attendee list" };

/** Android's share sheet doesn't get a file from `shareTempFile()` yet; once it does, this check can go. */
export const showsAttendeeDownload = (os: string): boolean => os === "ios";

/** One date's attendee list in the share sheet, for its hosts. The phone's copy goes when the sheet closes. */
export function DownloadAttendeeList({ groupId, eventId, date }: { groupId: string; eventId: string; date: string }) {
  const [making, setMaking] = useState(false);
  const running = useRef(false);

  async function download() {
    if (running.current) return;
    running.current = true;
    setMaking(true);
    try {
      const file = await backend.attendeeList(groupId, eventId, date);
      if (!file.ok) Alert.alert(file.message);
      else if (!(await shareTempFile({ folder: "attendee-list", name: file.fileName, contents: file.csv }, WHERE))) {
        Alert.alert(failureMessage(ATTENDEE_LIST_ACTION));
      }
    } catch {
      Alert.alert(failureMessage(ATTENDEE_LIST_ACTION, "network"));
    } finally {
      running.current = false;
      setMaking(false);
    }
  }

  if (!showsAttendeeDownload(Platform.OS)) return null;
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
