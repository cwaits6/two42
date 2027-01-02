import { Stack } from "expo-router";

import { useMember, useViewer } from "@/member/MemberContext";
import { ProfileEditForm } from "@/screens/ProfileEditForm";
import { useOwnProfile } from "@/screens/useOwnProfile";
import { useCloseForm } from "@/screens/useCloseForm";
import { backend } from "@/services";
import { todayIn } from "@/shared/servingDates";
import { useLoad } from "@/shared/useLoad";
import { Screen } from "@/ui/Screen";
import { Failed, Loading } from "@/ui/States";
import { pageTitle } from "@/ui/pageTitle";

export default function EditProfile() {
  const viewer = useViewer();
  const close = useCloseForm();
  const { groups, reload: reloadMember } = useMember();
  const { state, reload, refresh } = useOwnProfile("/profile/edit", { records: true });
  const since = useLoad(() => backend.ownMemberSince(viewer), [viewer.userId], "/profile/edit");
  const failed = state.status === "failed" ? state : since.state.status === "failed" ? since.state : null;
  const reloadAll = () => {
    reload();
    since.reload();
  };
  return (
    <>
      <Stack.Screen options={pageTitle("Edit profile")} />
      <Screen>
        {!failed && (state.status === "loading" || since.state.status === "loading") ? <Loading rows={3} label="Loading your profile" /> : null}
        {failed ? <Failed what="your profile" reference={failed.reference} onRetry={reloadAll} /> : null}
        {state.status === "ready" && state.data && since.state.status === "ready" ? (
          <ProfileEditForm
            memberSince={{ groups, saved: since.state.data, today: todayIn(viewer.timeZone) }}
            profile={state.data.profile}
            email={state.data.email}
            household={state.data.household}
            records={state.data.records}
            save={(update) => backend.saveProfile(viewer, update)}
            onChanged={refresh}
            onDone={(saved) => {
              // Home's greeting and the name on a new comment come from the member read once per sign-in.
              if (saved) reloadMember();
              close();
            }}
          />
        ) : null}
      </Screen>
    </>
  );
}
