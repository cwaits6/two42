import { Stack } from "expo-router";

import { HouseholdPersonForm } from "@/screens/HouseholdPersonFields";
import { useOwnProfile } from "@/screens/useOwnProfile";
import { useCloseForm } from "@/screens/useCloseForm";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { pageTitle } from "@/ui/pageTitle";

export default function AddPerson() {
  const close = useCloseForm();
  const { state, reload } = useOwnProfile("/household/add-person");
  const household = state.status === "ready" ? state.data?.household : null;
  return (
    <>
      <Stack.Screen options={pageTitle("Add someone without an account")} />
      <Screen>
        {state.status === "loading" ? <Loading rows={2} label="Loading your household" /> : null}
        {state.status === "failed" ? <Failed what="your household" reference={state.reference} onRetry={reload} /> : null}
        {state.status === "ready" && !household?.canEdit ? (
          <Empty message="The household’s primary member or spouse edits these details." />
        ) : null}
        {household?.canEdit ? <HouseholdPersonForm household={household} onDone={close} /> : null}
      </Screen>
    </>
  );
}
