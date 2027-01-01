import { Stack, useFocusEffect, useRouter, type Href } from "expo-router";
import { useCallback, useRef } from "react";
import { StyleSheet, View } from "react-native";

import type { AboutLeader } from "@/data/about";
import { useGroup } from "@/member/GroupContext";
import { backend } from "@/services";
import { initials, titledName } from "@/shared/names";
import { useLoad } from "@/shared/useLoad";
import { themedStyles } from "@/theme/themedStyles";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { AdaptiveRow, adaptiveText } from "@/ui/AdaptiveRow";
import { Avatar } from "@/ui/Avatar";
import { Card } from "@/ui/Card";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

import { summaryParagraphs } from "./aboutSummary";

const ROUTE = "/g/[groupId]/about";

function LeaderCard({ leader }: { leader: AboutLeader }) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <Card>
      <AdaptiveRow style={styles.leader}>
        <Avatar initials={initials(leader.person)} size={64} photo={leader.person?.avatar_url} />
        <View style={styles.leaderText}>
          <Text variant="bodyStrong">{titledName(leader.person)}</Text>
          {leader.title ? (
            <Text variant="callout" color={colors.muted}>
              {leader.title}
            </Text>
          ) : null}
          {leader.bio ? <Text variant="body">{leader.bio}</Text> : null}
        </View>
      </AdaptiveRow>
    </Card>
  );
}

/** The group's About page: its summary, when and where it meets, and its Leadership list. Leaders get Edit. */
export function AboutPage() {
  const colors = useColors();
  const styles = useStyles();
  const { viewer, group } = useGroup();
  const router = useRouter();
  const { state, reload, refresh, refreshing } = useLoad(
    () => backend.groupAbout(viewer, group.groupId),
    [group.groupId],
    ROUTE,
  );
  const edit = () => router.push(`/g/${group.groupId}/group/about-edit` as Href);

  // Edit About closes back to this page, which then shows what was saved.
  const seen = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (seen.current) refresh();
      seen.current = true;
    }, [refresh]),
  );

  const about = state.status === "ready" ? state.data : null;
  const summary = about ? summaryParagraphs(about.summary) : [];

  return (
    <>
      <Stack.Screen options={{ title: "About" }} />
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button hidden={!group.isLeader || !about} onPress={edit}>
          Edit
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Screen onRefresh={refresh} refreshing={refreshing}>
        <Text variant="title">{group.name}</Text>
        {state.status === "loading" ? <Loading rows={2} label="Loading this page" /> : null}
        {state.status === "failed" ? <Failed what="this page" reference={state.reference} onRetry={reload} /> : null}
        {about ? (
          <>
            {summary.length > 0 ? (
              <View style={styles.summary}>
                {summary.map((paragraph, i) => (
                  <Text
                    key={i}
                    variant={paragraph.kind === "heading" ? "heading" : "body"}
                    color={paragraph.kind === "quote" ? colors.subtle : colors.espresso}
                    style={paragraph.kind === "quote" ? styles.quote : undefined}
                  >
                    {paragraph.kind === "bullet" ? `•  ${paragraph.text}` : paragraph.text}
                  </Text>
                ))}
              </View>
            ) : (
              <Text variant="body" color={colors.muted}>
                The group summary hasn’t been written yet.
              </Text>
            )}
            {about.meeting ? (
              <Card>
                <Text variant="label" color={colors.subtle}>
                  Meeting time and place
                </Text>
                <Text variant="body" selectable>
                  {about.meeting}
                </Text>
              </Card>
            ) : null}
            <Text variant="heading">Leadership</Text>
            {about.leaders.length === 0 ? (
              <Empty
                message="No one listed yet."
                action={group.isLeader ? { label: "Add member", onPress: edit } : undefined}
              />
            ) : (
              about.leaders.map((leader) => <LeaderCard key={leader.profile_id} leader={leader} />)
            )}
          </>
        ) : null}
      </Screen>
    </>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    summary: { gap: space.md },
    quote: { borderLeftWidth: 3, borderLeftColor: colors.clayTint, paddingLeft: space.md },
    leader: { gap: space.md, alignItems: "flex-start" },
    leaderText: { ...adaptiveText, gap: space.xs },
  }),
);
