import { Stack, useLocalSearchParams, useRouter } from "expo-router";

import { useGroup } from "@/member/GroupContext";
import { ReportMessage } from "@/screens/messages/ReportMessage";
import { useConversation } from "@/screens/messages/useConversation";
import { Screen } from "@/ui/Screen";
import { Failed, Loading } from "@/ui/States";

export default function ReportMessageScreen() {
  const { conversationId, message } = useLocalSearchParams<{ conversationId: string; message: string }>();
  const { viewer } = useGroup();
  const router = useRouter();
  const { state, reload } = useConversation(viewer, conversationId, "/g/[groupId]/messages/[id]/report");
  if (state.status === "ready") {
    return <ReportMessage viewer={viewer} conversation={state.data} messageId={message ?? ""} onClose={() => router.back()} />;
  }
  return (
    <>
      <Stack.Screen options={{ title: "Report message" }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button onPress={() => router.back()}>Cancel</Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Screen>
        {state.status === "loading" ? <Loading rows={2} label="Loading the message" /> : null}
        {state.status === "failed" ? <Failed what="the message" reference={state.reference} onRetry={reload} /> : null}
      </Screen>
    </>
  );
}
