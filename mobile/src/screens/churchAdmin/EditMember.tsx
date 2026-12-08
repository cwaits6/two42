import { Stack, useRouter } from "expo-router";
import { Alert } from "react-native";

import { useMember, useViewer } from "@/member/MemberContext";
import { ProfileEditForm } from "@/screens/ProfileEditForm";
import { backend } from "@/services";
import { displayName } from "@/shared/names";
import { useLoad } from "@/shared/useLoad";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";

import { AdminOnly } from "./AdminOnly";

const ROUTE = "/profile/admin/members/edit/[id]";

function Form({ memberId }: { memberId: string }) {
  const viewer = useViewer();
  const router = useRouter();
  const { reload: reloadMember } = useMember();
  // The form saves its Email field and household as they open, so it never opens over a failed read.
  const { state, reload, refresh } = useLoad(
    async () => {
      const [member, households, records] = await Promise.all([
        backend.churchMember(viewer, memberId),
        backend.churchHouseholds(viewer),
        backend.ownProfileRecords(viewer, memberId),
      ]);
      return member ? { member, households, records } : null;
    },
    [viewer.userId, memberId],
    ROUTE,
  );
  const data = state.status === "ready" ? state.data : null;
  return (
    <>
      <Stack.Screen options={{ title: data ? `Edit ${displayName(data.member.profile)}` : "Edit member" }} />
      <Screen>
        {state.status === "loading" ? <Loading rows={3} label="Loading this member" /> : null}
        {state.status === "failed" ? <Failed what="this member" reference={state.reference} onRetry={reload} /> : null}
        {state.status === "ready" && !data ? <Empty message="This member is no longer in your church." /> : null}
        {data ? (
          <ProfileEditForm
            editingOther
            admin={{ households: data.households, withoutAccount: !data.member.hasLogin }}
            profile={data.member.profile}
            email={data.member.email}
            household={data.member.household}
            records={data.records}
            save={(update) => backend.saveChurchMember(viewer, memberId, update)}
            onChanged={refresh}
            onDone={(saved) => {
              if (saved) Alert.alert("Profile saved.");
              // The name Home greets comes from the member read once per sign-in.
              if (saved && memberId === viewer.userId) reloadMember();
              router.back();
            }}
          />
        ) : null}
      </Screen>
    </>
  );
}

/** Edit member: a church admin's edit of anyone's profile, their email and household included. */
export function EditMember({ memberId }: { memberId: string }) {
  return (
    <AdminOnly>
      <Form memberId={memberId} />
    </AdminOnly>
  );
}
