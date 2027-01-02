import { createContext, useContext, useEffect, type ReactNode } from "react";
import { StyleSheet } from "react-native";

import { signOutHere } from "@/auth/signOutHere";
import type { GroupMembership, Viewer } from "@/data/types";
import { backend, session } from "@/services";
import { noteAccess } from "@/shared/pageMemoryRules";
import { useStore } from "@/shared/store";
import { useLoad } from "@/shared/useLoad";

import { groupsChanged } from "./groupsChanged";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Button } from "@/ui/Button";
import { PageBody } from "@/ui/PageBody";
import { Failed, Loading } from "@/ui/States";

export type Member = {
  /** Null when the signed-in account has no profile in a church yet. */
  viewer: Viewer | null;
  groups: GroupMembership[];
  reload: () => void;
  /** True while the groups are read again over the ones on screen. */
  refreshing: boolean;
};

const MemberContext = createContext<Member | null>(null);

export function useMember(): Member {
  const member = useContext(MemberContext);
  if (!member) throw new Error("useMember outside MemberProvider");
  return member;
}

/** The signed-in member, on screens that only open for someone with a profile. */
export function useViewer(): Viewer {
  const { viewer } = useMember();
  if (!viewer) throw new Error("useViewer without a profile");
  return viewer;
}

/** The signed-in member's profile and groups, read once per sign-in. */
export function MemberProvider({ children }: { children: ReactNode }) {
  const colors = useColors();
  const state = useStore(session);
  const userId = state.status === "signedIn" ? state.userId : null;
  const { state: loaded, reload, refresh, refreshing } = useLoad(
    async () => {
      const viewer = await backend.viewer();
      const groups = viewer && viewer.role !== "pending" ? await backend.memberships(viewer) : [];
      noteAccess(viewer, groups);
      return { viewer, groups };
    },
    [userId],
    "/",
  );
  useEffect(() => groupsChanged.subscribe(refresh), [refresh]);

  if (loaded.status !== "ready") {
    return (
      <PageBody style={[styles.page, { backgroundColor: colors.paper }]}>
        {loaded.status === "loading" ? (
          <Loading label="Loading your groups" />
        ) : (
          <>
            <Failed what="your groups" reference={loaded.reference} onRetry={reload} />
            <Button kind="plain" label="Sign out" onPress={() => void signOutHere()} />
          </>
        )}
      </PageBody>
    );
  }
  // Rereads keep the screens mounted, so a pull to refresh never resets navigation.
  return <MemberContext.Provider value={{ ...loaded.data, reload: refresh, refreshing }}>{children}</MemberContext.Provider>;
}

const styles = StyleSheet.create({
  page: { flex: 1, justifyContent: "center", padding: space.xl, gap: space.lg },
});
