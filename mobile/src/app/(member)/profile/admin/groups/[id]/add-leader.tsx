import { useLocalSearchParams } from "expo-router";

import { AddLeader } from "@/screens/churchAdmin/GroupLeaders";

export default function AdminAddLeader() {
  const { id, replacing } = useLocalSearchParams<{ id: string; replacing?: string }>();
  return <AddLeader groupId={id} replacingId={replacing ?? null} />;
}
