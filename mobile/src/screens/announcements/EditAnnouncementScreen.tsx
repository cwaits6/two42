import { Stack, useRouter } from "expo-router";
import type { ReactNode } from "react";

import { useGroup } from "@/member/GroupContext";
import { backend } from "@/services";
import { useLoad } from "@/shared/useLoad";
import { Button } from "@/ui/Button";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";

import { AnnouncementForm } from "./AnnouncementForm";
import { managesAnnouncements } from "./managesAnnouncements";

const ONLY_MANAGERS = "Only people who manage this group’s announcements can add or edit them.";

function Closed({ children }: { children: ReactNode }) {
  const router = useRouter();
  return (
    <>
      <Stack.Screen options={{ title: "Announcement" }} />
      <Screen>
        {children}
        <Button kind="plain" label="Cancel" onPress={() => router.back()} />
      </Screen>
    </>
  );
}

/** Add announcement, for whoever manages the group's announcements. */
export function AddAnnouncementScreen() {
  const { group } = useGroup();
  if (!managesAnnouncements(group)) {
    return (
      <Closed>
        <Empty message={ONLY_MANAGERS} />
      </Closed>
    );
  }
  return <AnnouncementForm />;
}

/** Edit announcement: the form opens only on a read that landed, so its blanks never read as saved values. */
export function EditAnnouncementScreen({ id }: { id: string }) {
  const { viewer, group } = useGroup();
  const manages = managesAnnouncements(group);
  const { state, reload } = useLoad(
    () => (manages ? backend.managedAnnouncement(viewer, group.groupId, id) : Promise.resolve(null)),
    [group.groupId, id, manages],
    "/g/[groupId]/announcements/[id]/edit",
  );
  if (!manages) {
    return (
      <Closed>
        <Empty message={ONLY_MANAGERS} />
      </Closed>
    );
  }
  if (state.status === "ready" && state.data) return <AnnouncementForm announcement={state.data} />;
  return (
    <Closed>
      {state.status === "loading" ? <Loading rows={2} label="Loading the announcement" /> : null}
      {state.status === "failed" ? <Failed what="the announcement" reference={state.reference} onRetry={reload} /> : null}
      {state.status === "ready" ? <Empty message="This announcement isn’t available. It may have been deleted." /> : null}
    </Closed>
  );
}
