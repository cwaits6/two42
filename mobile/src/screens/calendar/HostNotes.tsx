import { StyleSheet, View } from "react-native";

import type { Viewer } from "@/data/types";
import { backend } from "@/services";
import { hostNoteHeading } from "@/shared/hostNotes";
import type { ReplyKey } from "@/shared/replies";
import { useKeptLoad } from "@/shared/useKeptLoad";
import { space } from "@/theme/tokens";
import { Card } from "@/ui/Card";
import { Failed } from "@/ui/States";
import { Text } from "@/ui/Text";

import { useEventChanges } from "./eventChanges";

/** What hosts wrote to the member about this event, newest first; nothing while it loads or when there is none. */
export function HostNotes({ viewer, of: { eventId, date }, isWhole }: { viewer: Viewer; of: Pick<ReplyKey, "eventId" | "date">; isWhole: boolean }) {
  const { state, reload, reread } = useKeptLoad(
    "hostNotes",
    () => backend.hostNotes(viewer, { eventId, date }, isWhole),
    [eventId, date, isWhole],
    "/g/[groupId]/calendar/[id]",
  );
  useEventChanges(reread);
  if (state.status === "loading") return null;
  // Everyone who opens the page sees this, so it says nothing of whether there is a note.
  if (state.status === "failed") return <Failed what="notes from hosts" reference={state.reference} onRetry={reload} />;
  if (state.data.length === 0) return null;
  return (
    <View style={styles.stack} testID="host-notes">
      {state.data.map((note) => (
        <Card key={note.id}>
          <Text variant="bodyStrong" accessibilityRole="header">
            {hostNoteHeading(note, viewer.timeZone)}
          </Text>
          <Text variant="body" selectable>
            {note.note}
          </Text>
        </Card>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({ stack: { gap: space.md } });
