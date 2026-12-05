import { useLocalSearchParams } from "expo-router";

import { EditLeader } from "@/screens/about/EditLeader";

export default function AboutEditLeader() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <EditLeader profileId={id} />;
}
