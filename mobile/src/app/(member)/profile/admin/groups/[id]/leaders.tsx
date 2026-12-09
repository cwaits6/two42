import { useLocalSearchParams } from "expo-router";

import { GroupLeaders } from "@/screens/churchAdmin/GroupLeaders";

export default function AdminGroupLeaders() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <GroupLeaders groupId={id} />;
}
