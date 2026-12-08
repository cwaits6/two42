import { useLocalSearchParams } from "expo-router";

import { FundForm } from "@/screens/give/FundForm";

export default function FundFormScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  return <FundForm id={id} />;
}
