import { useRouter, type Href } from "expo-router";
import { useEffect, useRef } from "react";
import { Alert, StyleSheet, View } from "react-native";

import type { WriteResult } from "@/data/backend";
import { useGroup } from "@/member/GroupContext";
import { backend } from "@/services";
import { useStore } from "@/shared/store";
import { useLoad } from "@/shared/useLoad";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { alertWords } from "@/ui/alertWords";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Row, RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

import { AboutHostingSection } from "./AboutHosting";
import { CalendarLinkCard } from "./CalendarLinkCard";
import { Notice } from "./Notice";
import { SupperCard } from "./SupperCard";
import { supperPage, type SupperPage, type WithdrawCopy } from "./supperPage";
import { supperSession } from "./supperSession";
import { formTitle, signUpSetup } from "./supperSignUp";
import {  } from "@/ui/Icon";

const ROUTE = "/g/[groupId]/group/supper-club";

const REMOVE_SIGN_UP: WithdrawCopy = {
  label: "Withdraw",
  title: "Withdraw from this rotation?",
  description: "Your sign-up is removed. You can sign up again while sign-ups are open.",
  done: "You've withdrawn.",
};

function confirm(copy: WithdrawCopy, write: () => Promise<WriteResult>) {
  Alert.alert(...alertWords(copy.title, copy.description, "Supper club"), [
    { text: "Cancel", style: "cancel" },
    {
      text: copy.label,
      style: "destructive",
      onPress: () =>
        void write().then((result) =>
          result.ok
            ? supperSession.wrote({ kind: "success", text: copy.done })
            : supperSession.say({ kind: "error", text: result.message }),
        ),
    },
  ], { cancelable: true });
}

/** The group's Supper club for this member: the sign-up while sign-ups are open, then their table. */
export function SupperClubScreen() {
  const colors = useColors();
  const { viewer, group } = useGroup();
  const router = useRouter();
  const { state, reload, refresh, refreshing } = useLoad(() => backend.supperClub(viewer, group), [group.groupId], ROUTE);
  const session = useStore(supperSession);
  const seen = useRef(session.writes);
  useEffect(() => {
    if (seen.current === session.writes) return;
    seen.current = session.writes;
    refresh();
  }, [session.writes, refresh]);
  // A line from an earlier visit says nothing about this one.
  useEffect(() => () => supperSession.say(null), []);

  const base = `/g/${group.groupId}/group/supper-club`;
  const read = state.status === "ready" ? state.data : null;
  const now = new Date();
  const page: SupperPage | null = read ? supperPage(read, viewer, group.groupId, now) : null;
  const setup = read ? signUpSetup(read, viewer, group.groupId, now) : null;
  const withdraw = (target: { partyId: string; copy: WithdrawCopy }) =>
    confirm(target.copy, () => backend.supperWithdraw(viewer, target.partyId, target.copy.label));

  return (
    <Screen onRefresh={refresh} refreshing={refreshing}>
      {state.status === "loading" ? <Loading label="Loading the Supper club" /> : null}
      {state.status === "failed" ? <Failed what="the Supper club" reference={state.reference} onRetry={reload} /> : null}
      {page && read ? (
        <>
          {page.kind === "none" ? (
            <>
              <Text variant="callout" color={colors.muted}>
                Suppers in members&apos; homes, a rotation at a time.
              </Text>
              <Empty message="No Supper club rotation yet" />
            </>
          ) : (
            <View>
              <Text variant="title">{page.header.title}</Text>
              <Text variant="callout" color={colors.muted}>
                {page.header.subtitle}
              </Text>
            </View>
          )}
          <Notice notice={session.notice} />

          {page.kind === "draft" ? (
            <Card>
              <Text>This rotation is a draft. Members see nothing until you open sign-ups.</Text>
            </Card>
          ) : null}

          {page.kind === "open" ? (
            <>
              <Card style={styles.card}>
                <Text>{page.help}</Text>
                {page.signUpBy ? <Text>{page.signUpBy}</Text> : null}
                {page.dates.length > 0 ? (
                  <View>
                    <Text variant="bodyStrong">Suppers</Text>
                    {page.dates.map((date) => (
                      <Text key={date}>{date}</Text>
                    ))}
                  </View>
                ) : null}
              </Card>
              {setup ? (
                <Card style={styles.card}>
                  <Text variant="heading">{formTitle(setup)}</Text>
                  {setup.existing ? (
                    <>
                      <Text>{setup.existing.partnerName ? `You and ${setup.existing.partnerName}` : "Just you"}</Text>
                      <Button label="Change sign-up" onPress={() => router.push(`${base}/sign-up` as Href)} />
                      <Button
                        kind="danger"
                        label={REMOVE_SIGN_UP.label}
                        onPress={() =>
                          confirm(REMOVE_SIGN_UP, () => backend.supperRemoveSignUp(viewer, setup.existing!.partyId))
                        }
                      />
                    </>
                  ) : (
                    <>
                      {setup.lastRotation ? (
                        <Text>Your answers from the last rotation are filled in. Change anything before you sign up.</Text>
                      ) : null}
                      <Button label={formTitle(setup)} onPress={() => router.push(`${base}/sign-up` as Href)} testID="supper-sign-up" />
                    </>
                  )}
                </Card>
              ) : (
                <Card style={styles.card}>
                  <Text>{page.closedLine}</Text>
                  {page.withdraw ? (
                    <Button kind="danger" label={page.withdraw.copy.label} onPress={() => withdraw(page.withdraw!)} />
                  ) : null}
                </Card>
              )}
            </>
          ) : null}

          {page.kind === "waitlistOffer" ? (
            <>
              <Text>You&apos;re not at a table for this rotation.</Text>
              <Card style={styles.card}>
                <Text variant="heading">Join the waiting list</Text>
                <Text>The tables are set. The leader seats you when there&apos;s room, and we let you know.</Text>
                <Button
                  label="Join the waiting list"
                  onPress={() => router.push(`${base}/sign-up?mode=waitlist` as Href)}
                />
              </Card>
            </>
          ) : null}

          {page.kind === "standing" ? (
            <Card style={styles.card}>
              <Text>{page.line}</Text>
              {page.withdraw ? (
                <Button kind="danger" label={page.withdraw.copy.label} onPress={() => withdraw(page.withdraw!)} />
              ) : null}
            </Card>
          ) : null}

          {page.kind === "table" ? (
            <>
              {page.upcoming.map((card) => (
                // A moved supper asks everyone again, so its card starts over.
                <SupperCard key={`${card.supperId}:${card.startsAt}`} card={card} read={read!} />
              ))}
              <CalendarLinkCard hasLink={page.hasFeedLink} />
              {page.past.length > 0 ? (
                <View style={styles.card}>
                  <Text variant="heading">Past suppers</Text>
                  {page.past.map((when) => (
                    <Text key={when}>{when}</Text>
                  ))}
                </View>
              ) : null}
              {page.withdraw ? (
                <Button kind="danger" label={page.withdraw.copy.label} onPress={() => withdraw(page.withdraw!)} />
              ) : null}
            </>
          ) : null}

          {read.canManage ? (
            <RowGroup>
              {page.kind !== "none" ? (
                <Row
                  icon="settings"
                  label="Manage rotation"
                  onPress={() => router.push(`${base}/rotation/${page.header.rotationId}` as Href)}
                  testID="supper-manage"
                />
              ) : null}
              {read.rotation?.status === "ended" ? (
                <Row
                  icon="next"
                  label="Start next rotation"
                  onPress={() => router.push(`${base}/rotation-form?from=${read.rotation!.id}` as Href)}
                />
              ) : null}
              {!read.rotation || read.rotation.status === "ended" ? (
                <Row
                  icon="add"
                  label="Add rotation"
                  onPress={() => router.push(`${base}/rotation-form` as Href)}
                  testID="supper-add-rotation"
                />
              ) : null}
            </RowGroup>
          ) : null}
          <AboutHostingSection text={read.aboutHosting} />
        </>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { gap: space.md },
});
