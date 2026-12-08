import { useLocalSearchParams } from "expo-router";

import { AddPartyScreen } from "@/screens/supperClub/leader/LeaderForms";

export default function SupperAddParty() {
  const { rotationId } = useLocalSearchParams<{ rotationId: string }>();
  return <AddPartyScreen rotationId={rotationId} />;
}
