import { Stack } from "expo-router";

import { stackOptions } from "@/ui/stackOptions";

export default function TabStack() {
  return <Stack screenOptions={stackOptions} />;
}
