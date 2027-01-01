import { Stack } from "expo-router";

import { useViewer } from "@/member/MemberContext";
import { PersonDetail } from "@/screens/PersonDetail";
import { saveContact } from "@/screens/saveContact";
import { backend } from "@/services";
import { useLoad } from "@/shared/useLoad";
import { useColors } from "@/theme/useColors";
import { Card } from "@/ui/Card";
import { Screen } from "@/ui/Screen";
import { Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";
import { pageTitle } from "@/ui/pageTitle";

/**
 * The member's own entry as other members see it. It carries no viewer and no
 * live details, as on the web: no Edit my details and no notices about the
 * church's records.
 */
export default function PreviewEntry() {
  const colors = useColors();
  const viewer = useViewer();
  const { state, reload, refresh, refreshing } = useLoad(() => backend.ownDirectoryEntry(viewer), [viewer.userId], "/profile/preview");
  const entry = state.status === "ready" ? state.data : null;
  return (
    <>
      <Stack.Screen options={pageTitle("How others see you")} />
      <Screen onRefresh={refresh} refreshing={refreshing}>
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
