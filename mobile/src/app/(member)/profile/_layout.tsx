import { Redirect, Stack } from "expo-router";

import { useMember } from "@/member/MemberContext";
import { useStackOptions } from "@/ui/stackOptions";

/** A page opened from outside the sheet, such as Edit my details in the Directory, keeps the menu under it to go back to. */
export const unstable_settings = { anchor: "index" };

/** The profile menu's own stack, so its pages open inside the sheet with a back button. */
export default function ProfileStack() {
  const { viewer } = useMember();
  const options = useStackOptions();
  // A link can open this route for an account with no profile; its pages all read one.
  if (!viewer) return <Redirect href="/" />;
  return (
    <Stack screenOptions={options}>
      {/* Presentation is read when a screen opens; set from inside the page, it moved the open form and left its title and typing behind. */}
      <Stack.Screen name="add-group" options={{ presentation: "modal" }} />
      <Stack.Screen name="add-family" options={{ presentation: "modal" }} />
      <Stack.Screen name="feedback" options={{ presentation: "modal" }} />
      <Stack.Screen name="admin/invite" options={{ presentation: "modal" }} />
      <Stack.Screen name="admin/members/invite/[id]" options={{ presentation: "modal" }} />
      <Stack.Screen name="admin/members/link/[id]" options={{ presentation: "modal" }} />
      <Stack.Screen name="admin/households/form" options={{ presentation: "modal" }} />
      <Stack.Screen name="admin/households/person" options={{ presentation: "modal" }} />
      <Stack.Screen name="admin/groups/add" options={{ presentation: "modal" }} />
      <Stack.Screen name="admin/import" options={{ presentation: "modal" }} />
    </Stack>
  );
}
