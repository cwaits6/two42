import { useLocalSearchParams } from "expo-router";

import { RotationFormScreen } from "@/screens/supperClub/leader/RotationFormScreen";

export default function SupperRotationForm() {
  const { rotationId, from } = useLocalSearchParams<{ rotationId?: string; from?: string }>();
  return <RotationFormScreen rotationId={rotationId} fromId={from} />;
}
