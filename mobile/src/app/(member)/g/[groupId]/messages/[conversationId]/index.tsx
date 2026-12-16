import { Stack, useLocalSearchParams, useRouter, type Href } from "expo-router";

import type { OpenConversation } from "@/data/messages/types";
import { useGroup } from "@/member/GroupContext";
import { Conversation } from "@/screens/messages/Conversation";
import { useConversation } from "@/screens/messages/useConversation";
import { useStore } from "@/shared/store";
import { useToolbarIcon } from "@/ui/Icon";
import { Screen } from "@/ui/Screen";
import { Failed, Loading } from "@/ui/States";

function Title({ conversation }: { conversation: OpenConversation }) {
  const view = useStore(conversation);
  return <Stack.Screen options={{ title: view.title }} />;
}

export default function ConversationScreen() {
  const { conversationId } = useLocalSearchParams<{ conversationId: string }>();
  const { viewer, group } = useGroup();
  const router = useRouter();
  const toolbarIcon = useToolbarIcon();
  const { state, reload } = useConversation(viewer, conversationId, "/g/[groupId]/messages/[id]");
  return (
    <>
      <Stack.Screen options={{ title: "" }} />
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button
          hidden={state.status !== "ready"}
          icon={toolbarIcon("info")}
          accessibilityLabel="Details"
          onPress={() => router.push(`/g/${group.groupId}/messages/${conversationId}/details` as Href)}
        />
      </Stack.Toolbar>
      {state.status === "ready" ? (
        <>
          <Title conversation={state.data} />
          <Conversation viewer={viewer} conversation={state.data} />
        </>
      ) : (
        <Screen>
          {state.status === "loading" ? <Loading label="Loading messages" /> : null}
          {state.status === "failed" ? <Failed what="these messages" reference={state.reference} onRetry={reload} /> : null}
        </Screen>
      )}
    </>
  );
}
