import { useLocalSearchParams } from "expo-router";

import { MoveSupperScreen } from "@/screens/supperClub/HostScreens";

export default function MoveSupper() {
  const { supperId } = useLocalSearchParams<{ supperId: string }>();
  return <MoveSupperScreen supperId={supperId} />;
}
