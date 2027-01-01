import { Stack } from "expo-router";

import { loadNotices } from "@/licenses/notices";
import { LicensesPage } from "@/screens/licenses/LicensesPage";
import { pageTitle } from "@/ui/pageTitle";

export default function OpenSourceLicenses() {
  return (
    <>
      <Stack.Screen options={pageTitle("Open source licenses")} />
      <LicensesPage notices={loadNotices()} />
    </>
  );
}
