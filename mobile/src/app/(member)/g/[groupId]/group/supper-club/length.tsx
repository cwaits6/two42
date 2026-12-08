import { useLocalSearchParams } from "expo-router";

import { SupperLengthScreen } from "@/screens/supperClub/HostScreens";

export default function SupperLength() {
  const { supperId, rotationId } = useLocalSearchParams<{ supperId: string; rotationId?: string }>();
  return <SupperLengthScreen supperId={supperId} rotationId={rotationId} />;
}
