import { useLocalSearchParams } from "expo-router";

import { MoveSupperScreen } from "@/screens/supperClub/HostScreens";

export default function MoveSupper() {
  const { supperId, rotationId } = useLocalSearchParams<{ supperId: string; rotationId?: string }>();
  return <MoveSupperScreen supperId={supperId} rotationId={rotationId} />;
}
