import { useLocalSearchParams } from "expo-router";

import { BringListScreen } from "@/screens/supperClub/HostScreens";

export default function SupperBringList() {
  const { supperId } = useLocalSearchParams<{ supperId: string }>();
  return <BringListScreen supperId={supperId} />;
}
