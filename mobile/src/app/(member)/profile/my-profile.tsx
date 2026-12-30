import { Stack, useFocusEffect, useRouter, type Href } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import { useViewer } from "@/member/MemberContext";
import { FamilyCard } from "@/screens/family/FamilyCard";
import { RecordsNoticeCard } from "@/screens/RecordsNoticeCard";
import { useOwnProfile } from "@/screens/useOwnProfile";
import { addressLines, monthDay } from "@/shared/format";
import { displayName, initials } from "@/shared/names";
import { formatPhone } from "@/shared/sanitize";
import { sayNameLine, socialProfileLinks, websiteDomain, websiteLabel } from "@/shared/socialProfiles";
import { colors, space } from "@/theme/tokens";
import { Avatar, HouseholdPhoto } from "@/ui/Avatar";
import { Row, RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";
import {  } from "@/ui/Icon";

export default function Profile() {
  const router = useRouter();
  const viewer = useViewer();
  const { state, reload, refresh: refreshProfile, refreshing } = useOwnProfile("/profile");
  const [refreshes, setRefreshes] = useState(0);
  const refresh = () => {
    refreshProfile();
    setRefreshes((n) => n + 1);
  };

  const seen = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (seen.current) {
        refreshProfile();
        setRefreshes((n) => n + 1);
      }
      seen.current = true;
    }, [refreshProfile]),
  );

  const data = state.status === "ready" ? state.data : null;
  const profile = data?.profile;
  const ownAddress = profile ? addressLines(profile) : "";
  // A member without an address of their own lives at the household's, as the web profile shows.
  const address = ownAddress || (data?.household ? addressLines(data.household) : "");
  const birthday = profile ? monthDay(profile.birth_month, profile.birth_day) : "";
  const work = profile ? [profile.occupation, profile.employer].filter(Boolean).join(" · ") : "";
  const sayName = profile ? sayNameLine(profile.phonetic_first_name, profile.phonetic_last_name) : null;
  const socials = socialProfileLinks(profile?.social_profiles);

  return (
    <>
      <Stack.Screen options={{ title: "My profile" }} />
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button hidden={!profile} onPress={() => router.push("/profile/profile-edit" as Href)}>
          Edit
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Screen onRefresh={refresh} refreshing={refreshing}>
        {state.status === "loading" ? <Loading rows={2} label="Loading your profile" /> : null}
        {state.status === "failed" ? <Failed what="your profile" reference={state.reference} onRetry={reload} /> : null}
        {state.status === "ready" && !profile ? <Empty message="Your profile isn’t set up yet. Finish it on the web." /> : null}
        {data && profile ? (
          <>
            <RecordsNoticeCard
              household={data.household ? { id: data.household.id, canEdit: data.household.canEdit } : null}
              onOpen={(screen) => router.push(`/profile/${screen}` as Href)}
              refreshes={refreshes}
            />
            <View style={styles.head}>
              <Avatar initials={initials(profile)} size={72} photo={profile.avatar_url} viewName={displayName(profile)} />
              <Text variant="title">{displayName(profile)}</Text>
              {sayName ? (
                <Text variant="callout" color={colors.muted}>
                  {"How to say it: "}
                  <Text variant="callout" style={styles.sayName}>
                    {sayName}
                  </Text>
                </Text>
              ) : null}
              {data.household?.family_name ? (
                <Text variant="callout" color={colors.muted}>{`${data.household.family_name} household`}</Text>
              ) : null}
            </View>
            {data.household ? (
              <HouseholdPhoto photo={data.household.photo_url} familyName={data.household.family_name} />
            ) : null}
            <RowGroup title="How others see you">
              {profile.phone_mobile ? <Row label={formatPhone(profile.phone_mobile)} detail="mobile" /> : null}
              {profile.phone_home ? <Row label={formatPhone(profile.phone_home)} detail="home" /> : null}
              {profile.phone_work ? <Row label={formatPhone(profile.phone_work)} detail="work" /> : null}
              {data.email ? (
                <Row label={data.email} detail={profile.hide_email ? "email · hidden from the directory" : "email"} />
              ) : null}
              {address ? <Row label={address} detail={ownAddress ? "address" : "household address"} /> : null}
              {birthday ? <Row label={birthday} detail="birthday" /> : null}
              {work ? <Row label={work} detail="occupation" /> : null}
              {profile.work_email ? <Row label={profile.work_email} detail="Work email" /> : null}
              {profile.website_url ? (
                <Row label={websiteDomain(profile.website_url)} detail={websiteLabel(profile.website_kind)} />
              ) : null}
              {socials.map((social) => (
                <Row key={social.service} label={social.username} detail={social.name} />
              ))}
              {profile.is_unlisted ? <Row label="Details hidden from the directory" /> : null}
            </RowGroup>
            {viewer.role === "pending" ? null : <FamilyCard refreshes={refreshes} />}
            <RowGroup>
              <Row
                icon="eye"
                testID="preview-entry"
                label="Preview my directory entry"
                onPress={() => router.push("/profile/preview" as Href)}
              />
              <Row
                icon="home"
                label="Household"
                detail={data.household?.family_name ?? null}
                onPress={() => router.push("/profile/household" as Href)}
              />
              <Row
                icon="key"
                label="Settings"
                detail="Email, password and your data"
                testID="profile-settings"
                onPress={() => router.push("/profile/settings" as Href)}
              />
            </RowGroup>
          </>
        ) : null}
      </Screen>
    </>
  );
}

const styles = StyleSheet.create({
  head: { alignItems: "center", gap: space.sm },
  sayName: { fontStyle: "italic" },
});
