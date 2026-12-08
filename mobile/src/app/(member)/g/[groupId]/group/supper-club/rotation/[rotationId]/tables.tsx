import { useLocalSearchParams } from "expo-router";

import { TablesScreen } from "@/screens/supperClub/leader/TablesScreen";

export default function SupperTables() {
  const { rotationId } = useLocalSearchParams<{ rotationId: string }>();
  return <TablesScreen rotationId={rotationId} />;
}
