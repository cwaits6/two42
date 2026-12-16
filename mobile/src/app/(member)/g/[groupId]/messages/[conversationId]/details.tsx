import { Stack, useLocalSearchParams, useRouter, type Href } from "expo-router";

import { useGroup } from "@/member/GroupContext";
import { ChatDetails } from "@/screens/messages/ChatDetails";
import { useConversation } from "@/screens/messages/useConversation";
import { Screen } from "@/ui/Screen";
import { Failed, Loading } from "@/ui/States";

export default function ConversationDetails() {
  const { conversationId } = useLocalSearchParams<{ conversationId: string }>();
  const { viewer, group } = useGroup();
  const router = useRouter();
  const { state, reload } = useConversation(viewer, conversationId, "/g/[groupId]/messages/[id]/details");
  return (
    <>
      <Stack.Screen options={{ title: "Details" }} />
      <Screen>
        {state.status === "loading" ? <Loading rows={2} label="Loading details" /> : null}
        {state.status === "failed" ? <Failed what="the details" reference={state.reference} onRetry={reload} /> : null}
        {state.status === "ready" ? (
          <ChatDetails
            viewer={viewer}
            conversation={state.data}
            onLeft={() => router.dismissTo(`/g/${group.groupId}/messages` as Href)}
          />
        ) : null}
      </Screen>
    </>
  );
}
