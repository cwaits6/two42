import { Stack, useNavigation, useRouter, type Href } from "expo-router";
import { showActionSheet } from "@/ui/actionSheet";
import { Icon } from "@/ui/Icon";
import { useEffect, useState } from "react";
import { Alert, Pressable, StyleSheet, View } from "react-native";

import { useGroup } from "@/member/GroupContext";
import type { LeaderEntry } from "@/shared/aboutChanges";
import { displayName, initials } from "@/shared/names";
import { MIN_TARGET, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Avatar } from "@/ui/Avatar";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Field } from "@/ui/Field";
import { FormTitle } from "@/ui/FormTitle";
import { readOutOnAndroid, useReadOutOnAndroid } from "@/ui/readOut";
import { Row, RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";
import { Empty } from "@/ui/States";
import { Text } from "@/ui/Text";
import { stay, useFormBack } from "@/ui/useFormBack";

import { useAboutDraft } from "./AboutDraft";
import { leaderActions } from "./aboutLists";
import { SUMMARY_FORMATTED, summaryParagraphs } from "./aboutSummary";

/** A leader's edit of the About page: the summary and the Leadership list, saved together. */
export function EditAbout() {
  const colors = useColors();
  const { group } = useGroup();
  const draft = useAboutDraft();
  const router = useRouter();
  const navigation = useNavigation();
  const [failure, setFailure] = useState<string | null>(null);
  const base = `/g/${group.groupId}/group/about-edit`;
  const { dirty, saving, leaderTyping } = draft;

  // A swipe down would close the sheet without asking; with changes to lose, only Cancel closes it.
  useEffect(() => {
    navigation.getParent()?.setOptions({ gestureEnabled: !dirty && !leaderTyping });
  }, [navigation, dirty, leaderTyping]);

  function cancel() {
    if (!dirty) {
      router.back();
      return;
    }
    Alert.alert("Leave without saving?", "Your changes to this page will be lost.", [
      { text: "Keep editing", style: "cancel" },
      { text: "Leave without saving", style: "destructive", onPress: () => router.back() },
    ]);
  }

  useFormBack(saving ? stay : cancel);
  useReadOutOnAndroid(failure);

  async function save() {
    if (saving || !dirty) return;
    setFailure(null);
    const saved = await draft.save();
    if (saved.ok) router.back();
    else setFailure(saved.message);
  }

  const nameOf = (leader: LeaderEntry) => displayName(draft.person(leader.profile_id));
  const openLeader = (leader: LeaderEntry) =>
    router.push({ pathname: `${base}/leader`, params: { id: leader.profile_id } } as Href);

  function remove(leader: LeaderEntry) {
    Alert.alert(
      `Remove ${nameOf(leader)} from the About page?`,
      "They stay in the group. Only their entry on this page goes, once you save.",
      [
        { text: "Cancel", style: "cancel" },
        { text: "Remove from page", style: "destructive", onPress: () => draft.removeLeader(leader.profile_id) },
      ],
    );
  }

  function move(leader: LeaderEntry, index: number, by: -1 | 1) {
    draft.moveLeader(leader.profile_id, by);
    readOutOnAndroid(`${nameOf(leader)}, ${index + 1 + by} of ${draft.leaders.length}`);
  }

  function openMenu(leader: LeaderEntry, index: number) {
    const actions = leaderActions(index, draft.leaders.length);
    showActionSheet(
      {
        title: nameOf(leader),
        options: [...actions.map((action) => action.label), "Cancel"],
        cancelButtonIndex: actions.length,
        destructiveButtonIndex: actions.findIndex((action) => action.kind === "remove"),
      },
      (chosen) => {
        const kind = actions[chosen]?.kind;
        if (kind === "edit") openLeader(leader);
        else if (kind === "up") move(leader, index, -1);
        else if (kind === "down") move(leader, index, 1);
        else if (kind === "remove") remove(leader);
      },
    );
  }

  const formatted = draft.summary.editable ? [] : summaryParagraphs(draft.storedSummary);

  return (
    <>
      <Stack.Screen options={{ title: "Edit About" }} />
      <Stack.Toolbar placement="left">
        {/* Closed mid-save, the save's own close would then dismiss the screen underneath. */}
        <Stack.Toolbar.Button disabled={saving} onPress={cancel}>
          Cancel
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button variant="done" disabled={!dirty || saving} onPress={() => void save()}>
          Save
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Screen>
        <FormTitle title="Edit About" />
        <Text variant="callout" color={colors.muted}>
          {`Changes here apply to ${group.name} only.`}
        </Text>
        {failure ? (
          <Text variant="callout" color={colors.danger} accessibilityRole="alert" testID="about-save-failure">
            {failure}
          </Text>
        ) : null}
        <Card>
          <Text variant="heading">Summary</Text>
          {draft.summary.editable ? (
            <Field
              label="Summary"
              value={draft.summaryText}
              onChangeText={draft.setSummaryText}
              editable={!saving}
              multiline
              testID="about-summary"
            />
          ) : (
            <>
              {formatted.map((paragraph, i) => (
                <Text key={i} variant="body" color={colors.subtle}>
                  {paragraph.kind === "bullet" ? `•  ${paragraph.text}` : paragraph.text}
                </Text>
              ))}
              <Text variant="callout" color={colors.muted}>
                {SUMMARY_FORMATTED}
              </Text>
            </>
          )}
        </Card>
        <View style={styles.section}>
          <Text variant="heading">Leadership</Text>
          <Text variant="callout" color={colors.muted}>
            Titles are shown on the About page. They change nothing about what a member can do.
          </Text>
        </View>
        {draft.leaders.length === 0 ? (
          <Empty message="No one listed yet." action={saving ? undefined : { label: "Add member", onPress: () => router.push(`${base}/add` as Href) }} />
        ) : (
          <>
            <RowGroup>
              {draft.leaders.map((leader, index) => {
                const person = draft.person(leader.profile_id);
                const name = displayName(person);
                return (
                  <Row
                    key={leader.profile_id}
                    testID={`about-leader-${leader.profile_id}`}
                    label={name}
                    detail={[leader.title, leader.bio || "No bio yet."].filter(Boolean).join(" · ")}
                    leading={<Avatar initials={initials(person)} size={44} photo={person?.avatar_url} />}
                    trailing={
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Actions for ${name}`}
                        disabled={saving}
                        onPress={() => openMenu(leader, index)}
                        style={({ pressed }) => [styles.more, pressed && styles.morePressed]}
                        testID={`about-leader-menu-${leader.profile_id}`}
                      >
                        <Icon name="more" size={20} tintColor={colors.clayText} />
                      </Pressable>
                    }
                  />
                );
              })}
            </RowGroup>
            <Button kind="secondary" label="Add member" disabled={saving} onPress={() => router.push(`${base}/add` as Href)} />
          </>
        )}
        <Text variant="callout" color={colors.muted} accessibilityLiveRegion="polite">
          {dirty ? "You have unsaved changes." : ""}
        </Text>
      </Screen>
    </>
  );
}

const styles = StyleSheet.create({
  section: { gap: space.xs },
  more: { width: MIN_TARGET, height: MIN_TARGET, alignItems: "center", justifyContent: "center" },
  morePressed: { opacity: 0.6 },
});
