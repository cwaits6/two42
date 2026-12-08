import { useLocalSearchParams } from "expo-router";

import { BringListScreen } from "@/screens/supperClub/HostScreens";

export default function SupperBringList() {
  const { supperId, rotationId } = useLocalSearchParams<{ supperId: string; rotationId?: string }>();
  return <BringListScreen supperId={supperId} rotationId={rotationId} />;
}
