import { Stack, useRouter } from "expo-router";
import { useEffect, useRef } from "react";
import { Platform, type ScrollViewInstance } from "react-native";

import { useMember, useViewer } from "@/member/MemberContext";
import { ProfileEditForm } from "@/screens/ProfileEditForm";
import { backend } from "@/services";
import { displayName } from "@/shared/names";
import { useLoad } from "@/shared/useLoad";
import { MIN_TARGET, space } from "@/theme/tokens";
import { BarTitle } from "@/ui/BarTitle";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";

import { AdminOnly } from "./AdminOnly";
import { showDialog } from "./dialog";

const ROUTE = "/profile/admin/members/edit/[id]";
const HEADER_ROOM = MIN_TARGET + space.xxl * 2;

function Form({ memberId }: { memberId: string }) {
  const viewer = useViewer();
  const router = useRouter();
  const { reload: reloadMember } = useMember();
  const scroller = useRef<ScrollViewInstance>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  // The form saves its Email field and household as they open, so it never opens over a failed read.
  const { state, reload, refresh } = useLoad(
    async () => {
      const [member, households, records] = await Promise.all([
        backend.churchMember(viewer, memberId),
        backend.churchHouseholds(viewer),
        backend.ownProfileRecords(viewer, memberId),
      ]);
      if (!member) return null;
      // Only someone with an account can be made Primary here.
      const householdsWithPrimary = member.hasLogin ? await backend.householdsWithPrimary(viewer, memberId) : null;
      return { member, households, records, householdsWithPrimary };
    },
    [viewer.userId, memberId],
    ROUTE,
  );
  const data = state.status === "ready" ? state.data : null;
  return (
    <>
      <Stack.Screen options={{ title: data ? `Edit ${displayName(data.member.profile)}` : "Edit member", ...(Platform.OS === "android" && { headerTitle: BarTitle }) }} />
      <Screen scrollRef={scroller}>
        {state.status === "loading" ? <Loading rows={3} label="Loading this member" /> : null}
        {state.status === "failed" ? <Failed what="this member" reference={state.reference} onRetry={reload} /> : null}
        {state.status === "ready" && !data ? <Empty message="This member is no longer in your church." /> : null}
        {data ? (
          <ProfileEditForm
            editingOther
            admin={{
              households: data.households,
              withoutAccount: !data.member.hasLogin,
              householdsWithPrimary: data.householdsWithPrimary,
              listings: async (householdId) => {
                const chosen = await backend.adminHousehold(viewer, householdId);
                if (!chosen) throw new Error("The household is gone");
                return chosen.people;
              },
              // Clear of the header, which the page scrolls under.
              scrollTo: (y) => scroller.current?.scrollTo({ y: Math.max(0, y - HEADER_ROOM), animated: true }),
            }}
            profile={data.member.profile}
            email={data.member.email}
            household={data.member.household}
            records={data.records}
            save={(update, same) => (same ? backend.saveChurchMember(viewer, memberId, update, same) : backend.saveChurchMember(viewer, memberId, update))}
            onChanged={refresh}
            onDone={(saved, message = "Profile saved.") => {
              if (saved) showDialog(message);
              // The name Home greets comes from the member read once per sign-in.
              if (saved && memberId === viewer.userId) reloadMember();
              // Left with Android's Back mid-save: going back again would close the page under this one.
              if (Platform.OS === "android" && !mounted.current) return;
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
