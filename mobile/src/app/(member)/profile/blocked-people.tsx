import { Stack } from "expo-router";

import { useViewer } from "@/member/MemberContext";
import { BlockedPeople } from "@/screens/account/BlockedPeople";
import { pageTitle } from "@/ui/pageTitle";

export default function BlockedPeopleScreen() {
  const viewer = useViewer();
  return (
    <>
      <Stack.Screen options={pageTitle("Blocked people")} />
      <BlockedPeople viewer={viewer} />
    </>
  );
}
