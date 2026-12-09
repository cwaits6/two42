import { useLocalSearchParams } from "expo-router";

import { HouseholdForm } from "@/screens/churchAdmin/HouseholdForm";

export default function HouseholdFormPage() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  return <HouseholdForm householdId={id || undefined} />;
}
