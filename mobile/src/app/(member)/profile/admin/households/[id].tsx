import { useLocalSearchParams } from "expo-router";

import { Household } from "@/screens/churchAdmin/Household";

export default function HouseholdPage() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <Household householdId={id} />;
}
