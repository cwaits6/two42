import { Stack } from "expo-router";

import { SupperClubScreen } from "@/screens/supperClub/SupperClubScreen";

export default function SupperClub() {
  return (
    <>
      <Stack.Screen options={{ title: "Supper club" }} />
      <SupperClubScreen />
    </>
  );
}
