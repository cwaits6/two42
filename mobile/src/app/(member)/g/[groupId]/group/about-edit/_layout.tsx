import { Stack, useRouter } from "expo-router";
import { StyleSheet, View } from "react-native";

import { useGroup } from "@/member/GroupContext";
import { AboutDraftProvider } from "@/screens/about/AboutDraft";
import { backend } from "@/services";
import { useLoad } from "@/shared/useLoad";
import { themedStyles } from "@/theme/themedStyles";
import { space } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { Empty, Failed, Loading } from "@/ui/States";
import { useStackOptions } from "@/ui/stackOptions";

/** Edit About: one stack sharing one draft, read once when it opens. */
export default function AboutEditStack() {
  const styles = useStyles();
  const { viewer, group } = useGroup();
  const router = useRouter();
  const options = useStackOptions();
  const { state, reload } = useLoad(
    () => backend.groupAbout(viewer, group.groupId),
    [group.groupId],
    "/g/[groupId]/about/edit",
  );

  // The editor never opens on a failed read: its blanks would read as saved values.
  if (!group.isLeader || state.status !== "ready") {
    return (
      <View style={styles.page}>
        {!group.isLeader ? (
          <Empty message="Only this group’s leaders can edit its About page." />
        ) : state.status === "failed" ? (
          <Failed what="the About page" reference={state.reference} onRetry={reload} />
        ) : (
          <Loading rows={2} label="Loading the About page" />
        )}
        <Button kind="plain" label="Cancel" onPress={() => router.back()} />
      </View>
    );
  }

  return (
    <AboutDraftProvider about={state.data}>
      <Stack screenOptions={options} />
    </AboutDraftProvider>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    page: { flex: 1, justifyContent: "center", padding: space.xl, gap: space.lg, backgroundColor: colors.paper },
  }),
);
