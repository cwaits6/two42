import { useLocalSearchParams } from "expo-router";

import { AdminHouseholdPersonForm } from "@/screens/churchAdmin/HouseholdPersonForm";

export default function HouseholdPersonPage() {
  const { household, person } = useLocalSearchParams<{ household: string; person?: string }>();
  return <AdminHouseholdPersonForm householdId={household} personId={person || undefined} />;
}
