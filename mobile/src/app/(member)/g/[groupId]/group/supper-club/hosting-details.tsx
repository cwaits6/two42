import { useLocalSearchParams } from "expo-router";

import { HostingDetailsScreen } from "@/screens/supperClub/leader/LeaderForms";

export default function SupperHostingDetails() {
  const { rotationId, partyId } = useLocalSearchParams<{ rotationId: string; partyId: string }>();
  return <HostingDetailsScreen rotationId={rotationId} partyId={partyId} />;
}
