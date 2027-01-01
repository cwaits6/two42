import { Stack } from "expo-router";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import type { PrayerAudience } from "@/data/types";
import { useGroup } from "@/member/GroupContext";
import { prayerPost } from "@/screens/prayerRules";
import { backend } from "@/services";
import { useBackWhileOpen } from "@/shared/useBackWhileOpen";
import { useLoad } from "@/shared/useLoad";
import { space } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { Field } from "@/ui/Field";
import { Screen } from "@/ui/Screen";
import { Segmented } from "@/ui/Segmented";
import { Failed, Loading } from "@/ui/States";
import { SwitchRow } from "@/ui/SwitchRow";
import { Text } from "@/ui/Text";

const MAX_LENGTH = 2000;

export default function AddPrayerRequest() {
  const { viewer, group } = useGroup();
  const backWhileOpen = useBackWhileOpen();
  const [body, setBody] = useState("");
  const [anonymous, setAnonymous] = useState(false);
  const [shareWith, setShareWith] = useState<PrayerAudience>("group");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Posting waits for the prayer team, so a request meant for the team never goes to the whole group.
  const { state, reload } = useLoad(
    () => backend.prayerTeam(viewer, group.groupId),
    [group.groupId],
    "/g/[groupId]/group/prayer/new",
  );
  const team = state.status === "ready" ? state.data : null;
  const toTeam = team !== null && shareWith === "prayer_team";

  async function post() {
    const text = body.trim();
    if (!text) {
      setError("Write your request first.");
      return;
    }
    if (state.status !== "ready") return;
    setBusy(true);
    setError(null);
    const draft = prayerPost(anonymous, shareWith, team);
    const result = await backend.addPrayerRequest(group.groupId, text, draft.anonymous, draft.shareWith);
    setBusy(false);
    if (result.ok) backWhileOpen();
    else setError(result.message);
  }

  return (
    <>
      <Stack.Screen options={{ title: "Share a request" }} />
      <Screen>
        <Field
          label="Request"
          value={body}
          onChangeText={setBody}
          multiline
          maxLength={MAX_LENGTH}
          autoFocus
          error={error}
          hint={`Shared with ${toTeam ? team.name : group.name}.`}
        />
        {state.status === "loading" ? <Loading rows={1} label="Loading who you can share with" /> : null}
        {state.status === "failed" ? (
          <Failed what="who you can share with" reference={state.reference} onRetry={reload} />
        ) : null}
        {team ? (
          <View style={styles.choice}>
            <Text variant="bodyStrong">Share with</Text>
            <Segmented
              options={[
                { value: "group", label: "Whole group" },
                { value: "prayer_team", label: team.name },
              ]}
              value={shareWith}
              onChange={setShareWith}
              disabled={busy}
            />
          </View>
        ) : null}
        <SwitchRow
          label="Share anonymously"
          detail={toTeam ? "Prayer team requests always show your name." : "Your name is hidden — only the request is shown."}
          value={anonymous && !toTeam}
          onChange={setAnonymous}
          disabled={toTeam || busy}
        />
        <Button label="Post request" busy={busy} disabled={state.status !== "ready"} onPress={() => void post()} testID="prayer-post" />
      </Screen>
    </>
  );
}

const styles = StyleSheet.create({
  choice: { gap: space.sm },
});
