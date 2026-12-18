import { Stack, useLocalSearchParams } from "expo-router";
import { ScrollView, StyleSheet } from "react-native";

import { useGroup } from "@/member/GroupContext";
import { ChatDetails } from "@/screens/messages/ChatDetails.android";
import { FailedNotice, LoadingRing, useMaterial } from "@/screens/messages/parts.android";
import { useConversation } from "@/screens/messages/useConversation";
import { READABLE_WIDTH, space } from "@/theme/tokens";

export default function ConversationDetails() {
  const { conversationId } = useLocalSearchParams<{ conversationId: string }>();
  const { viewer } = useGroup();
  const { values } = useMaterial();
  const { state, reload } = useConversation(viewer, conversationId, "/g/[groupId]/messages/[id]/details");
  return (
    <>
      <Stack.Screen options={{ title: "Details" }} />
      <ScrollView style={[styles.page, { backgroundColor: values.paper }]} contentContainerStyle={styles.content}>
        {state.status === "loading" ? <LoadingRing label="Loading details" /> : null}
        {state.status === "failed" ? <FailedNotice what="the details" reference={state.reference} onRetry={reload} /> : null}
        {state.status === "ready" ? <ChatDetails viewer={viewer} conversation={state.data} /> : null}
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: { padding: space.lg, paddingBottom: space.xxl * 2, width: "100%", maxWidth: READABLE_WIDTH, alignSelf: "center" },
});
