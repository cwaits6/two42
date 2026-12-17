import { useRouter, type Href } from "expo-router";

import { useGroup } from "@/member/GroupContext";
import { MessagesList } from "@/screens/messages/MessagesList";
import { TabHeader } from "@/screens/TabHeader";

export default function Messages() {
  const { group } = useGroup();
  const router = useRouter();
  return (
    <>
      <TabHeader
        title="Messages"
        add={{ label: "New message", onPress: () => router.push(`/g/${group.groupId}/messages/new` as Href) }}
      />
      <MessagesList />
    </>
  );
}
