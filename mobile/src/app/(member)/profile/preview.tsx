import { Stack } from "expo-router";

import { useViewer } from "@/member/MemberContext";
import { PersonDetail } from "@/screens/PersonDetail";
import { saveContact } from "@/screens/saveContact";
import { backend } from "@/services";
import { familyOthersSee } from "@/shared/familyLinks";
import { useLoad } from "@/shared/useLoad";
import { colors } from "@/theme/tokens";
import { Card } from "@/ui/Card";
import { Screen } from "@/ui/Screen";
import { Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

/**
 * The member's own entry as other members see it. It carries no viewer and no
 * live details, as on the web: no Edit my details and no notices about the
 * church's records.
 */
export default function PreviewEntry() {
  const viewer = useViewer();
  const { state, reload, refresh, refreshing } = useLoad(() => backend.ownDirectoryEntry(viewer), [viewer.userId], "/profile/preview");
  // Beside the entry, which shows without it and says when it couldn't be read.
  const family = useLoad(() => backend.myFamily(), [viewer.userId], "/profile/preview");
  const entry = state.status === "ready" ? state.data : null;
  return (
    <>
      <Stack.Screen options={{ title: "How others see you" }} />
      <Screen
        onRefresh={() => {
          refresh();
          family.refresh();
        }}
        refreshing={refreshing}>
        {state.status === "loading" ? <Loading rows={2} label="Loading your directory entry" /> : null}
        {state.status === "failed" ? <Failed what="your directory entry" reference={state.reference} onRetry={reload} /> : null}
        {entry?.unlisted ? (
          <Card testID="preview-hidden">
            <Text variant="bodyStrong">Your details are hidden from the directory.</Text>
            <Text variant="callout" color={colors.muted}>
              People in your groups see only your name and photo. To show the rest, turn off “Hide my details from the directory” on your profile and save.
            </Text>
          </Card>
        ) : null}
        {entry && !entry.unlisted ? (
          <PersonDetail
            person={entry.person}
            household={entry.household}
            controls={null}
            relatives={
              family.state.status === "ready"
                ? familyOthersSee(family.state.data, new Set(entry.household?.members.map((m) => m.id)))
                : []
            }
            relativesFailed={
              family.state.status === "failed" ? { reference: family.state.reference, onRetry: family.reload } : null
            }
            onSaveContact={(person) =>
              void saveContact(person, {
                household: entry.household,
                groupName: null,
                churchName: viewer.churchName ?? "",
                timeZone: viewer.timeZone,
              })
            }
          />
        ) : null}
      </Screen>
    </>
  );
}
