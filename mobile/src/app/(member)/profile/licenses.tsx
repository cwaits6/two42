import { Stack } from "expo-router";

import { loadNotices } from "@/licenses/notices";
import { LicensesPage } from "@/screens/licenses/LicensesPage";

export default function OpenSourceLicenses() {
  return (
    <>
      <Stack.Screen options={{ title: "Open source licenses" }} />
      <LicensesPage notices={loadNotices()} />
    </>
  );
}
