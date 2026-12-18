import { Stack, useRouter, type Href } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Alert, FlatList, Pressable, StyleSheet, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useGroup } from "@/member/GroupContext";
import { backend } from "@/services";
import { useLoad } from "@/shared/useLoad";
import { fonts, radius, READABLE_WIDTH, space } from "@/theme/tokens";
import { Avatar } from "@/ui/Avatar";
import { Icon } from "@/ui/Icon";
import { ANDROID_TARGET, MATERIAL_ITEM } from "@/ui/material";
import { Text } from "@/ui/Text";

import { markMessagesChanged } from "./messagesState";
import { FailedNotice, LoadingRing, MaterialButton, Notice, useMaterial } from "./parts.android";
import { nameInitials } from "./people";

const START_FAILED = "Couldn’t start it. Check your connection and try again.";

/** New message: choose one person and start a direct message with them. */
export function NewMessage() {
  const { viewer, group } = useGroup();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { values, roles } = useMaterial();
  const { state, reload } = useLoad(() => backend.messageablePeople(viewer), [viewer.userId], "/g/[groupId]/messages/new");
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Back works while Start is pending; a late answer must not move a screen the member already left.
  const left = useRef(false);
  useEffect(() => {
    left.current = false;
    return () => {
      left.current = true;
    };
  }, []);

  const people = state.status === "ready" ? state.data : null;
  const wanted = query.trim().toLowerCase();
  const shown = (people ?? []).filter((person) => !wanted || person.name.toLowerCase().includes(wanted));
  const canStart = chosen !== null && !busy;

  async function start() {
    if (!chosen || busy) return;
    setBusy(true);
    const result = await backend.startDirect(viewer, chosen).catch(() => ({ ok: false as const, message: START_FAILED }));
    if (result.ok) markMessagesChanged();
    if (left.current) return;
    setBusy(false);
    if (!result.ok) {
      Alert.alert("Message not started", result.message);
      return;
    }
    router.back();
    router.push(`/g/${group.groupId}/messages/${result.conversationId}` as Href);
  }

  return (
    <>
      <Stack.Screen
        options={{
          title: "New message",
          headerRight: () => (
            <MaterialButton kind="text" label="Start" disabled={!canStart} onPress={() => void start()} testID="new-message-start-top" />
          ),
        }}
      />
      <FlatList
        style={[styles.page, { backgroundColor: values.paper }]}
        contentContainerStyle={[styles.content, { paddingBottom: Math.max(insets.bottom, space.lg) + space.lg }]}
        keyboardShouldPersistTaps="handled"
        data={shown}
        keyExtractor={(person) => person.id}
        ListHeaderComponent={
          <View style={styles.head}>
            <View style={[styles.search, { backgroundColor: roles.surfaceContainer }]}>
              <Icon name="search" size={24} tintColor={roles.onSurfaceVariant} />
              <TextInput
                accessibilityLabel="Search people"
                placeholder="Search people"
                placeholderTextColor={roles.onSurfaceVariant}
                value={query}
                onChangeText={setQuery}
                autoCorrect={false}
                returnKeyType="search"
                cursorColor={values.clay}
                selectionColor={values.clayTint}
                style={[styles.input, { color: roles.onSurface }]}
                testID="new-message-search"
              />
            </View>
            <Text variant="callout" color={roles.onSurfaceVariant}>
              Choose the person to message.
            </Text>
            {state.status === "loading" ? <LoadingRing label="Loading people" /> : null}
            {state.status === "failed" ? <FailedNotice what="people" reference={state.reference} onRetry={reload} /> : null}
            {people && shown.length === 0 ? (
              <Notice message={wanted ? "No one matches your search." : "No one in your groups can be messaged yet."} />
            ) : null}
          </View>
        }
        renderItem={({ item: person }) => {
          const selected = chosen === person.id;
          return (
            <Pressable
              accessibilityRole="radio"
              accessibilityLabel={person.name}
              accessibilityState={{ selected, disabled: busy }}
              disabled={busy}
              onPress={() => setChosen(selected ? null : person.id)}
              android_ripple={{ color: roles.secondaryContainer }}
              style={[styles.row, selected && { backgroundColor: roles.secondaryContainer }]}
              testID={`new-message-person-${person.id}`}
            >
              <Avatar initials={nameInitials(person.name)} size={40} color={values.clayTint} textColor={values.clayDeep} photo={person.photo} />
              <Text variant="body" color={selected ? roles.onSecondaryContainer : roles.onSurface} style={styles.grow}>
                {person.name}
              </Text>
              <Icon
                name={selected ? "checkCircleFilled" : "circle"}
                size={24}
                tintColor={selected ? roles.onSecondaryContainer : roles.onSurfaceVariant}
              />
            </Pressable>
          );
        }}
        ListFooterComponent={
          // The same action as the top bar's Start, within reach of a thumb at the end of the list.
          <MaterialButton label="Start message" disabled={!canStart} onPress={() => void start()} style={styles.start} testID="new-message-start" />
        }
      />
    </>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: { paddingTop: space.md, width: "100%", maxWidth: READABLE_WIDTH, alignSelf: "center" },
  head: { gap: space.md, paddingHorizontal: space.lg, paddingBottom: space.sm },
  search: {
    minHeight: MATERIAL_ITEM,
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    paddingHorizontal: space.lg,
    borderRadius: radius.pill,
  },
  input: { flex: 1, minHeight: ANDROID_TARGET, fontFamily: fonts.body, fontSize: 17 },
  row: { minHeight: MATERIAL_ITEM, flexDirection: "row", alignItems: "center", gap: space.lg, paddingHorizontal: space.lg, paddingVertical: space.sm },
  grow: { flex: 1 },
  start: { marginHorizontal: space.lg, marginTop: space.lg },
});
