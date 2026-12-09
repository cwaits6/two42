import { Stack, useFocusEffect, useRouter, type Href } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, StyleSheet, View } from "react-native";

import type { ChurchSettings } from "@/data/churchSettingsBackend";
import type { Viewer } from "@/data/types";
import { useViewer } from "@/member/MemberContext";
import { ChoiceRows } from "@/screens/groupSettings/ChoiceRows";
import { Notice, type NoticeMessage } from "@/screens/groupSettings/Notice";
import { backend } from "@/services";
import { POLICY_COPY, POLICY_OPTIONS } from "@/shared/groupCreationCopy";
import type { GroupCreationPolicy } from "@/shared/groupCreation";
import {
  PRAYER_RETENTION_OPTIONS,
  PRAYER_RETENTION_PERIODS,
  parsePrayerRetention,
  prayerRetentionConfirmation,
  type PrayerRetention,
} from "@/shared/prayerRetention";
import { timeZoneLabel } from "@/shared/timeZones";
import { useLoad } from "@/shared/useLoad";
import { colors, space } from "@/theme/tokens";
import { Card } from "@/ui/Card";
import { Row, RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";
import { Failed, Loading } from "@/ui/States";
import { SwitchRow } from "@/ui/SwitchRow";
import { Text } from "@/ui/Text";

import { AdminOnly } from "./AdminOnly";
import { useSettingSave } from "./useSettingSave";

const ROUTE = "/profile/admin/settings";

/** Each control takes `read` up as it changes and calls `onStale` to read the settings again. */
type NoticeProps = { viewer: Viewer; onNotice: (notice: NoticeMessage | null) => void; read: object; onStale: () => void };

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={styles.section}>
      <Text variant="heading" accessibilityRole="header">
        {title}
      </Text>
      {children}
    </View>
  );
}

function DirectorySetting({ viewer, onNotice, read, onStale, orgWide }: NoticeProps & { orgWide: boolean }) {
  const { value, saving, save } = useSettingSave(orgWide, {
    write: (next) => backend.saveDirectoryVisibility(viewer, next),
    saved: (next) => (next ? "Members can now see everyone in the church." : "Members now see only people who share a group with them."),
    action: "change who can see the directory",
    onNotice,
    read,
    onStale,
  });
  return (
    <Card>
      <SwitchRow
        label="Directory visible to the whole church"
        detail="Otherwise members see only people who share a group with them."
        value={value}
        disabled={saving}
        onChange={(next) => void save(next)}
        testID="settings-directory"
      />
    </Card>
  );
}

function GroupSettings({ viewer, onNotice, read, onStale, groups }: NoticeProps & { groups: NonNullable<ChurchSettings["groups"]> }) {
  const discovery = useSettingSave(groups.discoveryOn, {
    write: (next) => backend.saveGroupDiscovery(viewer, next),
    saved: (next) => (next ? "Members can now find and request to join groups." : "Members now see only the groups they belong to."),
    action: "update the setting",
    onNotice,
    read,
    onStale,
  });
  const policy = useSettingSave<GroupCreationPolicy>(groups.policy, {
    write: (next) => backend.saveGroupCreationPolicy(viewer, next),
    saved: (next) => POLICY_COPY[next].saved,
    action: "save who can add groups",
    onNotice,
    read,
    onStale,
  });
  return (
    <>
      <Card>
        <SwitchRow
          label="Members can find and request to join groups"
          detail="When off, members see only the groups they belong to. Leaders can still add people directly. Each group can be more private than this setting, never less."
          value={discovery.value}
          disabled={discovery.saving}
          onChange={(next) => void discovery.save(next)}
          testID="settings-discovery"
        />
      </Card>
      <ChoiceRows
        title="Who can add groups"
        options={POLICY_OPTIONS}
        value={policy.value}
        disabled={policy.saving}
        onChange={(next) => void policy.save(next)}
        testID="settings-policy"
      />
      <Text variant="callout" color={colors.muted}>
        {POLICY_COPY[policy.value].description}
      </Text>
    </>
  );
}

function GivingSetting({ viewer, onNotice, read, onStale, on }: NoticeProps & { on: boolean }) {
  const { value, saving, save } = useSettingSave(on, {
    write: (next) => backend.saveStewardsCanManage(viewer, next),
    saved: (next) => (next ? "Members can add their own funds." : "Only leaders can add and edit funds."),
    action: "update the setting",
    onNotice,
    read,
    onStale,
  });
  return (
    <Card>
      <SwitchRow
        label="Members can add their own funds"
        detail="When off, only leaders can add and edit funds. When on, members can also add and edit a fund that goes to them. Existing funds stay visible either way."
        value={value}
        disabled={saving}
        onChange={(next) => void save(next)}
        testID="settings-giving"
      />
    </Card>
  );
}

function PrayerSetting({ viewer, onNotice, read, onStale, retention }: NoticeProps & { retention: PrayerRetention }) {
  const { value, saving, save } = useSettingSave<PrayerRetention>(retention, {
    write: (next) => backend.savePrayerRetention(viewer, next),
    saved: (next) => (next === "off" ? "Prayer requests will be kept." : `Prayer requests will be deleted after ${PRAYER_RETENTION_PERIODS[next]}.`),
    action: "save the prayer request setting",
    onNotice,
    read,
    onStale,
  });

  function choose(raw: string) {
    const next = parsePrayerRetention(raw);
    // Picking the period in force must not warn of a deletion that changes nothing.
    if (next === value) return;
    if (next === "off") {
      void save(next);
      return;
    }
    // A period deletes prayer requests, so it waits for the church admin to agree.
    const { title, description, confirmLabel } = prayerRetentionConfirmation(next);
    Alert.alert(title, description, [
      { text: "Cancel", style: "cancel" },
      { text: confirmLabel, style: "destructive", onPress: () => void save(next) },
    ]);
  }

  return (
    <>
      <Text variant="callout" color={colors.muted}>
        Prayer requests are kept unless you choose a time here. The time counts from the day a request was posted, and deleting happens each
        night.
      </Text>
      <ChoiceRows
        title="Old prayer requests"
        options={PRAYER_RETENTION_OPTIONS}
        value={String(value)}
        disabled={saving}
        onChange={choose}
        testID="settings-prayer"
      />
    </>
  );
}

function Settings({
  data,
  onNotice,
  onRetry,
  onStale,
}: {
  data: ChurchSettings;
  onNotice: (notice: NoticeMessage | null) => void;
  onRetry: () => void;
  onStale: () => void;
}) {
  const viewer = useViewer();
  const router = useRouter();
  const failed = (section: keyof ChurchSettings["failed"], what: string) => (
    <Failed what={what} reference={data.failed[section] ?? ""} onRetry={onRetry} />
  );
  return (
    <>
      <Section title="Directory">
        {data.directoryOrgWide === null ? (
          failed("directory", "the directory setting")
        ) : (
          <DirectorySetting viewer={viewer} onNotice={onNotice} read={data} onStale={onStale} orgWide={data.directoryOrgWide} />
        )}
      </Section>
      <Section title="Groups">
        {data.groups === null ? (
          failed("groups", "the group settings")
        ) : (
          <GroupSettings viewer={viewer} onNotice={onNotice} read={data} onStale={onStale} groups={data.groups} />
        )}
      </Section>
      <Section title="Giving">
        {data.stewardsCanManage === null ? (
          failed("giving", "the giving setting")
        ) : (
          <GivingSetting viewer={viewer} onNotice={onNotice} read={data} onStale={onStale} on={data.stewardsCanManage} />
        )}
      </Section>
      <Section title="Events">
        {data.timeZone === null ? (
          failed("timeZone", "the time zone")
        ) : (
          <>
            <RowGroup>
              <Row
                label="Time zone"
                detail={timeZoneLabel(data.timeZone)}
                accessibilityHint="Opens the list of time zones"
                onPress={() => router.push({ pathname: "/profile/admin/time-zone", params: { current: data.timeZone } } as Href)}
                testID="settings-time-zone"
              />
            </RowGroup>
            <Text variant="callout" color={colors.muted}>
              Every event time is entered and shown in this zone.
            </Text>
          </>
        )}
      </Section>
      <Section title="Prayer requests">
        {data.prayerRetention === null ? (
          failed("prayer", "the prayer request setting")
        ) : (
          <PrayerSetting viewer={viewer} onNotice={onNotice} read={data} onStale={onStale} retention={data.prayerRetention} />
        )}
      </Section>
    </>
  );
}

function Page() {
  const viewer = useViewer();
  const { state, reload, refresh, refreshing } = useLoad(() => backend.churchSettings(viewer), [viewer.userId], ROUTE);
  const [notice, setNotice] = useState<NoticeMessage | null>(null);
  const data = state.status === "ready" ? state.data : null;

  const again = useRef(refresh);
  useEffect(() => {
    again.current = refresh;
  });
  const shown = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (shown.current) again.current();
      shown.current = true;
    }, []),
  );

  return (
    <>
      <Stack.Screen options={{ title: "Church settings" }} />
      <Screen onRefresh={refresh} refreshing={refreshing}>
        <Notice notice={notice} />
        {state.status === "loading" ? <Loading label="Loading church settings" /> : null}
        {state.status === "failed" ? <Failed what="church settings" reference={state.reference} onRetry={reload} /> : null}
        {/* Each control takes up every new read, unless its own save is running. */}
        {data ? <Settings data={data} onNotice={setNotice} onRetry={reload} onStale={refresh} /> : null}
      </Screen>
    </>
  );
}

/** Church settings: the web's settings, each saving as it changes. */
export function ChurchSettingsScreen() {
  return (
    <AdminOnly>
      <Page />
    </AdminOnly>
  );
}

const styles = StyleSheet.create({
  section: { gap: space.sm },
});
