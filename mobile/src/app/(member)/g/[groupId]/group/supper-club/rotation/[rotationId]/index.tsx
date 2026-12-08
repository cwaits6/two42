import { useLocalSearchParams } from "expo-router";

import { RotationScreen } from "@/screens/supperClub/leader/RotationScreen";

export default function SupperRotation() {
  const { rotationId } = useLocalSearchParams<{ rotationId: string }>();
  return <RotationScreen rotationId={rotationId} />;
}
