import { Stack, useFocusEffect, useRouter, type Href } from "expo-router";
import { useCallback, useRef } from "react";

import { useGroup } from "@/member/GroupContext";
import { useOwnProfile } from "@/screens/useOwnProfile";
import { addressLines, monthDay } from "@/shared/format";
import { displayName, initials } from "@/shared/names";
import { openWeb } from "@/shared/openWeb";
import { formatPhone } from "@/shared/sanitize";
import { colors } from "@/theme/tokens";
import { Avatar } from "@/ui/Avatar";
import { Button, HeaderButton } from "@/ui/Button";
import { Row, RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

const RELATIONSHIP: Record<string, string> = { primary: "Primary", spouse: "Spouse", child: "Child", other: "Other" };

export default function Household() {
  const { group } = useGroup();
  const router = useRouter();
  const { state, reload, refresh, refreshing } = useOwnProfile("/household");

  const seen = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (seen.current) refresh();
      seen.current = true;
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []),
  );

  const data = state.status === "ready" ? state.data : null;
  const household = data?.household ?? null;
  const address = household ? addressLines(household) : "";
  const withAccount = household?.people.filter((p) => !p.noAccount) ?? [];
  const others = household?.people.filter((p) => p.noAccount) ?? [];

  return (
    <>
      <Stack.Screen
        options={{
          title: "Household",
          headerRight: () =>
            household?.canEdit ? (
              <HeaderButton label="Edit" onPress={() => router.push(`/g/${group.groupId}/more/household-edit` as Href)} />
            ) : null,
        }}
      />
      <Screen onRefresh={refresh} refreshing={refreshing}>
        {state.status === "loading" ? <Loading rows={2} label="Loading your household" /> : null}
        {state.status === "failed" ? <Failed what="your household" reference={state.reference} onRetry={reload} /> : null}
        {data && !household ? <Empty message="You aren’t in a household yet." /> : null}
        {data && household ? (
          <>
            <Text variant="title">{household.family_name ?? "Household"}</Text>
            <RowGroup title="Household details">
              {household.phoneOwner ? (
                <Row
                  label={household.phoneOwner.phone_mobile ? formatPhone(household.phoneOwner.phone_mobile) : "None"}
                  detail={household.phoneOwner.label}
                />
              ) : (
                <Row label={household.phone_home ? formatPhone(household.phone_home) : "None"} detail="shared home phone" />
              )}
              <Row label={address || "None"} detail="address" />
            </RowGroup>
            <RowGroup title="Members with an account">
              <Row
                label={displayName(data.profile)}
                detail="You"
                leading={<Avatar initials={initials(data.profile)} size={36} />}
              />
              {withAccount.map((p) => (
                <Row
                  key={p.id}
                  label={displayName(p)}
                  detail={[RELATIONSHIP[p.relationship ?? ""], "They edit their own profile"].filter(Boolean).join(" · ")}
                  leading={<Avatar initials={initials(p)} size={36} />}
                />
              ))}
            </RowGroup>
            {others.length > 0 ? (
              <RowGroup title="Others in your household">
                {others.map((p) => (
                  <Row
                    key={p.id}
                    label={displayName(p)}
                    detail={[
                      RELATIONSHIP[p.relationship ?? ""],
                      monthDay(p.birth_month, p.birth_day) ? `Birthday ${monthDay(p.birth_month, p.birth_day)}` : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                    leading={<Avatar initials={initials(p)} size={36} />}
                  />
                ))}
              </RowGroup>
            ) : null}
            {household.canEdit ? (
              <Button kind="secondary" label="Add or remove people on the web" onPress={() => openWeb("/household")} />
            ) : (
              <Text variant="callout" color={colors.muted}>
                The household’s primary member or spouse edits these details.
              </Text>
            )}
          </>
        ) : null}
      </Screen>
    </>
  );
}
