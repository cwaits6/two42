import { Stack, useRouter, type Href } from "expo-router";

import { useViewer } from "@/member/MemberContext";
import { Row, RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";

import { AdminOnly } from "./AdminOnly";
import { ADMIN_SECTIONS, waitingDetail } from "./sections";
import { useRequestsWaiting } from "./useRequestsWaiting";

function Sections() {
  const viewer = useViewer();
  const router = useRouter();
  const waiting = useRequestsWaiting(viewer);
  return (
    <>
      <Stack.Screen options={{ title: "Church admin" }} />
      <Screen>
        <RowGroup>
          {ADMIN_SECTIONS.map((section) => (
            <Row
              key={section.key}
              icon={section.icon}
              label={section.label}
              count={section.key === "requests" ? waitingDetail(waiting) : null}
              onPress={() => router.push(section.route as Href)}
              testID={`admin-${section.key}`}
            />
          ))}
        </RowGroup>
      </Screen>
    </>
  );
}

/** Church admin's pages. */
export function ChurchAdminHome() {
  return (
    <AdminOnly>
      <Sections />
    </AdminOnly>
  );
}
