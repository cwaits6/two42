import { Redirect, Stack, useFocusEffect, useRouter, type Href } from "expo-router";
import { useCallback, useEffect, useRef } from "react";

import { useGroup } from "@/member/GroupContext";
import { backend } from "@/services";
import { openWeb } from "@/shared/openWeb";
import { useLoad } from "@/shared/useLoad";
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
  const counts = sections.some((s) => s.app === "requests");
  // The count is a hint beside one row, so the page never waits on it or fails with it.
  const { state, refresh, refreshing } = useLoad(
    () => (counts ? backend.waitingJoinRequests(viewer, group.groupId) : Promise.resolve(null)),
    [group.groupId, counts],
    "/g/[groupId]/settings",
  );
  const waiting = state.status === "ready" ? state.data : null;

  // Back from Requests, the count reads again.
  const seen = useRef(false);
  const latestRefresh = useRef(refresh);
  useEffect(() => {
    latestRefresh.current = refresh;
  });
  useFocusEffect(
    useCallback(() => {
      if (seen.current) latestRefresh.current();
      seen.current = true;
    }, []),
  );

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
                detail={section.app === "requests" ? requestsDetail(waiting) : null}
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
