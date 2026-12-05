import { useLocalSearchParams } from "expo-router";

import { SignUpScreen } from "@/screens/supperClub/SignUpScreen";

export default function SupperSignUp() {
  const { mode } = useLocalSearchParams<{ mode?: string }>();
  return <SignUpScreen waitlist={mode === "waitlist"} />;
}
