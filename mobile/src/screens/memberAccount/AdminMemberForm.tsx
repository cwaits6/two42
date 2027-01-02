import { Stack, useLocalSearchParams } from "expo-router";
import type { ReactNode } from "react";
import { Platform } from "react-native";

import type { ChurchMemberDetail } from "@/data/churchAdminBackend";
import { useViewer } from "@/member/MemberContext";
import { AdminOnly } from "@/screens/churchAdmin/AdminOnly";
import { backend } from "@/services";
import type { LinkAccountCandidate } from "@/shared/linkToAccount";
import { useLoad } from "@/shared/useLoad";
import { BarTitle } from "@/ui/BarTitle";
import { Empty, Failed, Loading } from "@/ui/States";

import { FormFrame } from "./FormFrame";

type FormFor = { groupId: string; member: ChurchMemberDetail; accounts: LinkAccountCandidate[] };

function Loader({ title, withAccounts, children }: { title: string; withAccounts: boolean; children: (loaded: FormFor) => ReactNode }) {
  const { id, group: groupId } = useLocalSearchParams<{ id: string; group?: string }>();
  const viewer = useViewer();
  const { state, reload } = useLoad(
    async () => {
      const [member, memberGroups, accounts] = await Promise.all([
        backend.churchMember(viewer, id),
        backend.memberGroups(viewer, id),
        withAccounts ? backend.churchAccounts(viewer) : [],
      ]);
      const groupHeld = memberGroups.find((g) => g.id === groupId)?.id;
      return { member, groupHeld, accounts };
    },
    [id, groupId],
    "/profile/admin/members/[id]",
  );
  if (state.status === "ready") {
    const { member, groupHeld, accounts } = state.data;
    if (member && !member.hasLogin && groupHeld) return children({ groupId: groupHeld, member, accounts });
  }
  return (
    <FormFrame title={title}>
      {state.status === "loading" ? <Loading rows={1} label="Loading this member" /> : null}
      {state.status === "failed" ? <Failed what="this member" reference={state.reference} onRetry={reload} /> : null}
      {state.status === "ready" ? (
        <Empty
          message={
            !state.data.member
              ? "This member is no longer in your church."
              : state.data.member.hasLogin
                ? "This member already has an account."
                : "This member isn’t in the group anymore."
          }
        />
      ) : null}
    </FormFrame>
  );
}

/** Loads the member a church admin's form is for and the group its email names; anyone else is sent to their profile menu. */
export function AdminMemberForm({ title, withAccounts = false, children }: { title: string; withAccounts?: boolean; children: (loaded: FormFor) => ReactNode }) {
  return (
    <AdminOnly>
      {/* Here and not in the frame: a group's own pages are still light under a top bar that follows the mode, where this title would not. */}
      {Platform.OS === "android" ? <Stack.Screen options={{ headerTitle: BarTitle }} /> : null}
      <Loader title={title} withAccounts={withAccounts}>
        {children}
      </Loader>
    </AdminOnly>
  );
}
