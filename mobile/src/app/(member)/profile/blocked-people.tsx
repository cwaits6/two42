import { Stack } from "expo-router";

import { useViewer } from "@/member/MemberContext";
import { BlockedPeople } from "@/screens/account/BlockedPeople";

export default function BlockedPeopleScreen() {
  const viewer = useViewer();
  return (
    <>
      <Stack.Screen options={{ title: "Blocked people" }} />
      <BlockedPeople viewer={viewer} />
    </>
  );
}
