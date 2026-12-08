import { useLocalSearchParams } from "expo-router";

import { DateScreen } from "@/screens/supperClub/leader/LeaderForms";

export default function SupperRotationDate() {
  const { rotationId, dateId } = useLocalSearchParams<{ rotationId: string; dateId?: string }>();
  return <DateScreen rotationId={rotationId} dateId={dateId} />;
}
