import { useRouter } from "expo-router";
import { useEffect, useEffectEvent, useState } from "react";
import { Alert, ScrollView, StyleSheet } from "react-native";

import { managesTeams, type ServingTeamRead, type ServingWriteResult } from "@/data/servingBackend";
import { useGroup } from "@/member/GroupContext";
import { backend } from "@/services";
import { formatServingDate, openDatesAfter } from "@/shared/servingDates";
import { useBackWhileOpen } from "@/shared/useBackWhileOpen";
import { useLoad } from "@/shared/useLoad";
import { colors, space } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { Segmented } from "@/ui/Segmented";
import { Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

import { teamPage } from "./servingTeam";
import { sheetOutcome, sheetRequest, type SheetRequest } from "./sheet";
import { allWeeksLabel, alsoServe, attendeesFor, ownDateAction, signupTitle, whoIsOn, type SignupChoice, type Who } from "./signupChoices";

const ROUTE = "/g/[groupId]/group/serving/sign-up";

type Spouse = { id: string; name: string };
type SignUp = { kind: "signUp"; date: string; today: string; spouse: Spouse | null; extraDates: string[] };
type Change = { kind: "change"; date: string; today: string; signupId: string; spouse: Spouse; attendeeIds: string[] };

/** What the date can still be asked, or null once it was taken, cancelled or closed since the page showed it. */
function choicesFor({ kind, date }: SheetRequest, read: ServingTeamRead | null, userId: string, manages: boolean): SignUp | Change | null {
  if (!read) return null;
  const page = teamPage(read, userId, manages);
  const row = page.months.flatMap((month) => month.rows).find((r) => r.date === date);
  if (!row) return null;
  const { today, spouse } = read;
  if (kind === "signUp") {
    if (row.entry || !page.canSignUp) return null;
    const taken = new Set(read.signups.map((s) => s.service_date));
    return { kind, date, today, spouse, extraDates: openDatesAfter(date, read.dates, (d) => !taken.has(d), read.settings?.extra_weeks ?? 0) };
  }
  if (!row.entry || !spouse || ownDateAction(row.entry, userId, true) !== "change") return null;
  return { kind, date, today, spouse, signupId: row.entry.id, attendeeIds: row.entry.attendeeIds };
}

function Question({ text }: { text: string }) {
  return <Text variant="bodyStrong">{text}</Text>;
}

/**
 * The questions a sign-up can ask: who is serving, when the member has a
 * spouse on the team, and whether to take the following weeks, when the team
 * asks for them. Both at once share one Sign up button; one alone is two buttons.
 */
function SignUpChoices({ request, busy, onSubmit }: { request: SignUp; busy: boolean; onSubmit: (choice: SignupChoice) => void }) {
  const { date, today, spouse, extraDates } = request;
  const [who, setWho] = useState<"both" | "me">("both");
  const [more, setMore] = useState<"yes" | "no">("yes");
  // Of two buttons, the spinner goes on the one pressed.
  const [pressed, setPressed] = useState<"first" | "second" | null>(null);
  const press = (which: "first" | "second", choice: SignupChoice) => {
    setPressed(which);
    onSubmit(choice);
  };

  if (spouse && extraDates.length > 0) {
    return (
      <>
        <Question text="Who's serving?" />
        <Segmented
          options={[
            { value: "both", label: `Me & ${spouse.name}` },
            { value: "me", label: "Just me" },
          ]}
          value={who}
          onChange={setWho}
        />
        <Question text={alsoServe(extraDates, today)} />
        <Segmented
          options={[
            { value: "yes", label: "Yes" },
            { value: "no", label: "No" },
          ]}
          value={more}
          onChange={setMore}
        />
        <Button
          label="Sign up"
          busy={busy}
          onPress={() => onSubmit({ includeSpouse: who === "both", extraDates: more === "yes" ? extraDates : [] })}
        />
      </>
    );
  }

  if (spouse) {
    return (
      <>
        <Button
          label={`Me & ${spouse.name}`}
          busy={busy && pressed === "first"}
          disabled={busy}
          onPress={() => press("first", { includeSpouse: true, extraDates: [] })}
        />
        <Button
          kind="secondary"
          label="Just me"
          busy={busy && pressed === "second"}
          disabled={busy}
          onPress={() => press("second", { includeSpouse: false, extraDates: [] })}
        />
      </>
    );
  }

  if (extraDates.length === 0) return <Button label="Sign up" busy={busy} onPress={() => onSubmit({ includeSpouse: false, extraDates: [] })} />;

  return (
    <>
      <Button
        label={allWeeksLabel(extraDates)}
        busy={busy && pressed === "first"}
        disabled={busy}
        onPress={() => press("first", { includeSpouse: false, extraDates })}
      />
      <Button
        kind="secondary"
        label={`Just ${formatServingDate(date, today)}`}
        busy={busy && pressed === "second"}
        disabled={busy}
        onPress={() => press("second", { includeSpouse: false, extraDates: [] })}
      />
    </>
  );
}

function ChangeChoices({
  request,
  userId,
  busy,
  onSave,
  onCancelDate,
}: {
  request: Change;
  userId: string;
  busy: boolean;
  onSave: (who: Who) => void;
  onCancelDate: () => void;
}) {
  const { spouse } = request;
  const [who, setWho] = useState<Who>(() => whoIsOn(request.attendeeIds, userId, spouse.id));
  return (
    <>
      <Question text="Who's serving?" />
      <Segmented
        options={[
          { value: "both", label: `Me & ${spouse.name}` },
          { value: "me", label: "Just me" },
          { value: "spouse", label: `Just ${spouse.name}` },
        ]}
        value={who}
        onChange={setWho}
      />
      <Button label="Save" busy={busy} onPress={() => onSave(who)} />
      <Button kind="secondary" label="Cancel this date" disabled={busy} onPress={onCancelDate} />
    </>
  );
}

/** The sheet a date's Sign up or Change opens. Its answer goes to the team page beneath it, which reads again. */
export function SignupSheet() {
  const router = useRouter();
  // Taken once: the team page clears nothing, and a second sheet replaces the request before it opens.
  const [request] = useState(() => sheetRequest.get());
  return (
    <ScrollView style={styles.page} contentContainerStyle={styles.content}>
      {request ? (
        <DateChoices request={request} />
      ) : (
        <>
          <Text variant="body" color={colors.muted}>
            Choose a date on the team’s page to sign up.
          </Text>
          <Button kind="secondary" label="Close" onPress={() => router.back()} />
        </>
      )}
    </ScrollView>
  );
}

function DateChoices({ request }: { request: SheetRequest }) {
  const { viewer, group } = useGroup();
  const back = useBackWhileOpen();
  const { teamId, date } = request;
  const { state, reload } = useLoad(() => backend.servingTeam(viewer, group, teamId), [group.groupId, teamId], ROUTE);
  const [busy, setBusy] = useState(false);
  const choices = state.status === "ready" ? choicesFor(request, state.data, viewer.userId, managesTeams(group)) : null;

  function close(result: ServingWriteResult) {
    sheetOutcome.set({ teamId, result });
    back();
  }

  async function finish(write: Promise<ServingWriteResult>) {
    setBusy(true);
    const result = await write;
    setBusy(false);
    close(result);
  }

  // The team page beneath reads again, and shows what became of the date.
  const nothingToAsk = state.status === "ready" && !choices;
  const leave = useEffectEvent(() => close({ ok: false, message: "" }));
  useEffect(() => {
    if (nothingToAsk) leave();
  }, [nothingToAsk]);

  if (state.status === "failed") return <Failed what="the schedule" reference={state.reference} onRetry={reload} />;
  if (!choices) return <Loading rows={1} label="Loading the schedule" />;

  const { today } = choices;
  if (choices.kind === "signUp") {
    const { spouse, extraDates } = choices;
    return (
      <>
        <Text variant="title">
          {spouse || extraDates.length > 0 ? signupTitle(date, today, spouse?.name ?? null, extraDates) : formatServingDate(date, today)}
        </Text>
        <SignUpChoices
          request={choices}
          busy={busy}
          onSubmit={(choice) =>
            void finish(
              backend.servingSignUp({
                teamId,
                date,
                attendeeIds: choice.includeSpouse && spouse ? [viewer.userId, spouse.id] : [viewer.userId],
                extraDates: choice.extraDates,
                today,
              }),
            )
          }
        />
      </>
    );
  }
  return (
    <>
      <Text variant="title">{formatServingDate(date, today)}</Text>
      <ChangeChoices
        request={choices}
        userId={viewer.userId}
        busy={busy}
        onSave={(who) => void finish(backend.servingChange(choices.signupId, attendeesFor(who, viewer.userId, choices.spouse.id)))}
        onCancelDate={() =>
          Alert.alert(`Cancel your serving for ${formatServingDate(date, today)}?`, "That date will open back up for someone else.", [
            { text: "Keep serving", style: "cancel" },
            { text: "Cancel serving", style: "destructive", onPress: () => void finish(backend.servingCancel(choices.signupId)) },
          ])
        }
      />
    </>
  );
}

const styles = StyleSheet.create({
  page: { flexGrow: 0, backgroundColor: colors.paper },
  content: { padding: space.lg, paddingTop: space.xl, gap: space.lg },
});
