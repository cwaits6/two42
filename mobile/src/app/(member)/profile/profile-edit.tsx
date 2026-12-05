import { Stack, useRouter } from "expo-router";

import { useMember, useViewer } from "@/member/MemberContext";
import { ProfileEditForm } from "@/screens/ProfileEditForm";
import { useOwnProfile } from "@/screens/useOwnProfile";
import { backend } from "@/services";
import { Screen } from "@/ui/Screen";
import { Failed, Loading } from "@/ui/States";

export default function EditProfile() {
  const viewer = useViewer();
  const router = useRouter();
  const { reload: reloadMember } = useMember();
  const { state, reload, refresh } = useOwnProfile("/profile/edit", { records: true });
  return (
    <>
      <Stack.Screen options={{ title: "Edit profile" }} />
      <Screen>
        {state.status === "loading" ? <Loading rows={3} label="Loading your profile" /> : null}
        {state.status === "failed" ? <Failed what="your profile" reference={state.reference} onRetry={reload} /> : null}
        {state.status === "ready" && state.data ? (
          <ProfileEditForm
            profile={state.data.profile}
            email={state.data.email}
            household={state.data.household}
            records={state.data.records}
            save={(update) => backend.saveProfile(viewer, update)}
            onChanged={refresh}
            onDone={(saved) => {
              // Home's greeting and the name on a new comment come from the member read once per sign-in.
              if (saved) reloadMember();
              router.back();
            }}
          />
        ) : null}
      </Screen>
    </>
  );
}
