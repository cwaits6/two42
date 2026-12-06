import { Redirect, Stack } from "expo-router";

import { useMember } from "@/member/MemberContext";
import { useStackOptions } from "@/ui/stackOptions";

/** Find a group as its own sheet, for the places with no stack of their own to show it in. */
export default function FindAGroupStack() {
  const { viewer } = useMember();
  const options = useStackOptions();
  // A link can open this route for an account the church has not approved, which joins nothing.
  if (!viewer || viewer.role === "pending") return <Redirect href="/" />;
  return (
    <Stack screenOptions={options}>
      {/* Presentation is read when a screen opens; set from inside the page, it moved the open form and left its title and typing behind. */}
      <Stack.Screen name="add" options={{ presentation: "modal" }} />
    </Stack>
  );
}
