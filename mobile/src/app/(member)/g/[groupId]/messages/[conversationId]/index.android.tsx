import { Stack, useLocalSearchParams, useRouter, type Href } from "expo-router";
import { useHeaderHeight } from "expo-router/react-navigation";
import { Pressable, StyleSheet, View } from "react-native";

import type { OpenConversation } from "@/data/messages/types";
import { useGroup } from "@/member/GroupContext";
import { Conversation } from "@/screens/messages/Conversation.android";
import { FailedNotice, LoadingRing, useMaterial } from "@/screens/messages/parts.android";
import { useConversation } from "@/screens/messages/useConversation";
import { useStore } from "@/shared/store";
import { space } from "@/theme/tokens";
import { Icon } from "@/ui/Icon";
import { ANDROID_TARGET } from "@/ui/material";

function Title({ conversation }: { conversation: OpenConversation }) {
  const view = useStore(conversation);
  return <Stack.Screen options={{ title: view.title }} />;
}

function DetailsButton({ onPress }: { onPress: () => void }) {
  const { roles } = useMaterial();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Details"
      onPress={onPress}
      android_ripple={{ color: roles.secondaryContainer, borderless: true, radius: ANDROID_TARGET / 2 }}
      style={styles.button}
      testID="conversation-details"
    >
      <Icon name="info" size={24} tintColor={roles.onSurface} />
    </Pressable>
  );
}

export default function ConversationScreen() {
  const { conversationId } = useLocalSearchParams<{ conversationId: string }>();
  const { viewer, group } = useGroup();
  const router = useRouter();
  const { values } = useMaterial();
  const headerHeight = useHeaderHeight();
  const { state, reload } = useConversation(viewer, conversationId, "/g/[groupId]/messages/[id]");
  const ready = state.status === "ready";
  return (
    <>
      <Stack.Screen
        options={{
          title: "",
          headerRight: ready
            ? () => <DetailsButton onPress={() => router.push(`/g/${group.groupId}/messages/${conversationId}/details` as Href)} />
            : undefined,
        }}
      />
      {state.status === "ready" ? (
        <>
          <Title conversation={state.data} />
          <Conversation viewer={viewer} conversation={state.data} headerHeight={headerHeight} />
        </>
      ) : (
        <View style={[styles.page, { backgroundColor: values.paper }]}>
          {state.status === "loading" ? <LoadingRing label="Loading messages" /> : null}
          {state.status === "failed" ? <FailedNotice what="these messages" reference={state.reference} onRetry={reload} /> : null}
        </View>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, padding: space.lg },
  button: { width: ANDROID_TARGET, height: ANDROID_TARGET, alignItems: "center", justifyContent: "center" },
});
