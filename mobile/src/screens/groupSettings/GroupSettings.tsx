import { Redirect, Stack, useRouter, type Href } from "expo-router";

import { useGroup } from "@/member/GroupContext";
import { backend } from "@/services";
import { keepWhenUnread } from "@/shared/keepUnread";
import { openWeb } from "@/shared/openWeb";
import { useKeptLoad } from "@/shared/useKeptLoad";
import { Row, RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";

import { settingsSections } from "./sections";

/** The requests waiting beside the Requests row; nothing at zero or when they couldn't be counted. */
export function requestsDetail(waiting: number | null): string | null {
  return waiting ? `${waiting} waiting` : null;
}

/** Group settings: the web's sections this viewer opens, the app's own pages pushed and the rest on the web. */
export function GroupSettings() {
  const { viewer, group } = useGroup();
  const router = useRouter();
  const sections = settingsSections(group);
  const settings = sections.some((s) => s.app === "requests");
  // The count is a hint beside one row, so the page never waits on it or fails with it.
  const { state, refresh, refreshing } = useKeptLoad(
    "waitingJoinRequests",
    () => (settings ? backend.waitingJoinRequests(viewer, group.groupId) : Promise.resolve(null)),
    [group.groupId, settings],
    "/g/[groupId]/settings",
    { merge: keepWhenUnread },
  );
  const waiting = state.status === "ready" ? state.data : null;

  if (sections.length === 0) return <Redirect href={`/g/${group.groupId}/group` as Href} />;
  const base = `/g/${group.groupId}`;
  return (
    <>
      <Stack.Screen options={{ title: "Group settings" }} />
      <Screen onRefresh={refresh} refreshing={refreshing}>
        <RowGroup title={group.name}>
          {sections.map((section) =>
            section.app ? (
              <Row
                key={section.href}
                icon={section.icon}
                label={section.label}
                count={section.app === "requests" ? requestsDetail(waiting) : null}
                onPress={() => router.push(`${base}/group/settings/${section.app}` as Href)}
                testID={`settings-${section.app}`}
              />
            ) : (
              <Row
                key={section.href}
                icon={section.icon}
                label={section.label}
                detail="On the web"
                onPress={() => void openWeb(`${base}${section.href}`)}
              />
            ),
          )}
        </RowGroup>
      </Screen>
    </>
  );
}
