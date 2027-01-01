import { useLocalSearchParams } from "expo-router";

import { AddFamily } from "@/screens/family/AddFamily";

/** `member` is a member without an account, whom a church admin adds family for. */
export default function AddFamilyRoute() {
  const { member } = useLocalSearchParams<{ member?: string }>();
  return <AddFamily memberId={member} />;
}
