import { StyleSheet, View } from "react-native";

import { useMember } from "@/member/MemberContext";
import { backend } from "@/services";
import { monthDay } from "@/shared/format";
import { displayName, initials } from "@/shared/names";
import { formatPhone } from "@/shared/sanitize";
import { useKeptLoad } from "@/shared/useKeptLoad";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Avatar } from "@/ui/Avatar";
import { Row, RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

/** What a person waiting for approval has on their profile. They add the rest in setup, once approved. */
export default function PendingProfile() {
  const colors = useColors();
  const { viewer } = useMember();
  const { state, reload, refresh, refreshing } = useKeptLoad(
    "pendingProfile",
    async () => (viewer ? backend.ownProfile(viewer) : null),
    [viewer?.userId],
    "/pending-profile",
  );
  const own = state.status === "ready" ? state.data : null;
  const profile = own?.profile;
  const birthday = profile ? monthDay(profile.birth_month, profile.birth_day) : "";
  const work = profile ? [profile.occupation, profile.employer].filter(Boolean).join(" · ") : "";

  return (
    <Screen onRefresh={refresh} refreshing={refreshing}>
      {state.status === "loading" ? <Loading rows={2} label="Loading your profile" /> : null}
      {state.status === "failed" ? <Failed what="your profile" reference={state.reference} onRetry={reload} /> : null}
      {state.status === "ready" && !profile ? <Empty message="Your profile has nothing on it yet." /> : null}
      {own && profile ? (
        <>
          <View style={styles.head}>
            <Avatar initials={initials(profile)} size={72} photo={profile.avatar_url} />
            <Text variant="title">{displayName(profile)}</Text>
          </View>
          <RowGroup title="Your details">
            {own.email ? <Row label={own.email} detail="email" /> : null}
            {profile.phone_mobile ? <Row label={formatPhone(profile.phone_mobile)} detail="mobile" /> : null}
            {profile.phone_home ? <Row label={formatPhone(profile.phone_home)} detail="home" /> : null}
            {profile.phone_work ? <Row label={formatPhone(profile.phone_work)} detail="work" /> : null}
            {birthday ? <Row label={birthday} detail="birthday" /> : null}
            {work ? <Row label={work} detail="occupation" /> : null}
          </RowGroup>
          <Text variant="callout" color={colors.muted}>
            Once a church admin approves your account, the app takes you through setting up the rest of your profile.
          </Text>
        </>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  head: { alignItems: "center", gap: space.sm },
});
