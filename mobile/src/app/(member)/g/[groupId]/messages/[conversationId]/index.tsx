import { Stack, useLocalSearchParams, useRouter, type Href } from "expo-router";
import { useHeaderHeight } from "expo-router/react-navigation";
import { Platform } from "react-native";

import type { OpenConversation } from "@/data/messages/types";
import { useGroup } from "@/member/GroupContext";
import { Conversation } from "@/screens/messages/Conversation";
import { WhenUnlocked } from "@/screens/messages/lock/LockedMessages";
import { useConversation } from "@/screens/messages/useConversation";
import { useConversationSafety } from "@/screens/messages/useConversationSafety";
import { useStore } from "@/shared/store";
import { colors } from "@/theme/tokens";
import { useToolbarIcon } from "@/ui/Icon";
import { Screen } from "@/ui/Screen";
import { Failed, Loading } from "@/ui/States";

function Title({ conversation }: { conversation: OpenConversation }) {
  const view = useStore(conversation);
  return <Stack.Screen options={{ title: view.title }} />;
}

export default function ConversationScreen() {
  const { viewer } = useGroup();
  return (
    <WhenUnlocked viewer={viewer} title="Messages">
      <OpenedConversation />
    </WhenUnlocked>
  );
}

function OpenedConversation() {
  const { conversationId } = useLocalSearchParams<{ conversationId: string }>();
  const { viewer, group } = useGroup();
  const router = useRouter();
  const toolbarIcon = useToolbarIcon();
  const headerHeight = useHeaderHeight();
  const { state, reload } = useConversation(viewer, conversationId, "/g/[groupId]/messages/[id]");
  const safety = useConversationSafety(viewer, conversationId);
  return (
    <>
      {/* The list is drawn upside down, and the system's blur under a see-through header then covers all of it. */}
      <Stack.Screen
        options={{
          title: "",
          headerTransparent: false,
          headerStyle: { backgroundColor: colors.paper },
          scrollEdgeEffects: { top: "hidden", bottom: "hidden" },
        }}
      />
      {/* Android's top bar can leave a button undrawn when `hidden` turns off, so there the bar gets it once the messages are ready. */}
      {Platform.OS !== "android" || state.status === "ready" ? (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button
            hidden={state.status !== "ready"}
            icon={toolbarIcon("info")}
            accessibilityLabel="Details"
            onPress={() => router.push(`/g/${group.groupId}/messages/${conversationId}/details` as Href)}
          />
        </Stack.Toolbar>
      ) : null}
      {state.status === "ready" ? (
        <>
          <Title conversation={state.data} />
          <Conversation viewer={viewer} conversation={state.data} headerHeight={headerHeight} safety={safety} />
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
