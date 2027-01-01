import { Stack } from "expo-router";
import { Platform } from "react-native";

import { AdminOnly } from "@/screens/churchAdmin/AdminOnly";
import { GroupForm } from "@/screens/groups/GroupForm";
import { BarTitle } from "@/ui/BarTitle";

/** Add group from Church admin's Groups: the church admin names the leader. */
export default function AdminAddGroup() {
  return (
    <AdminOnly>
      {/* Here and not in the form: its other pages are still light under a top bar that follows the mode, where this title would not. */}
      {Platform.OS === "android" ? <Stack.Screen options={{ headerTitle: BarTitle }} /> : null}
      <GroupForm kind="create" />
    </AdminOnly>
  );
}
