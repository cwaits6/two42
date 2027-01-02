import { Stack, useRouter, type Href } from "expo-router";
import { Platform } from "react-native";

import { useViewer } from "@/member/MemberContext";
import { openWeb } from "@/shared/openWeb";
import { useStacked } from "@/ui/AdaptiveRow";
import { Row, RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";

import { AdminOnly } from "./AdminOnly";
import { ADMIN_SECTIONS, waitingDetail } from "./sections";
import { useRequestsWaiting } from "./useRequestsWaiting";

function Sections() {
  const viewer = useViewer();
  const router = useRouter();
  const waiting = useRequestsWaiting(viewer);
  // On a narrow Android phone a pill that moves under its label spills over the row's edge, so large text has the count as a detail.
  const under = useStacked() && Platform.OS === "android" ? "detail" : "count";
  return (
    <>
      <Stack.Screen options={{ title: "Church admin" }} />
      <Screen>
        <RowGroup>
          {ADMIN_SECTIONS.map((section) =>
            "route" in section ? (
              <Row
                key={section.key}
                icon={section.icon}
                label={section.label}
                {...(section.key === "requests" && { [under]: waitingDetail(waiting) })}
                onPress={() => router.push(section.route as Href)}
                testID={`admin-${section.key}`}
              />
            ) : (
              <Row
                key={section.key}
                icon={section.icon}
                label={section.label}
                detail="On the web"
                onPress={() => void openWeb(section.web)}
                testID={`admin-${section.key}`}
              />
            ),
          )}
        </RowGroup>
      </Screen>
    </>
  );
}

/** Church admin's pages: those the app has open here, the rest on the web. */
export function ChurchAdminHome() {
  return (
    <AdminOnly>
      <Sections />
    </AdminOnly>
  );
}
