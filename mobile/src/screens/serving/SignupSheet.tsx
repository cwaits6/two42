import { useRouter } from "expo-router";
import { useState } from "react";
import { Alert, Platform, ScrollView, StyleSheet } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { ServingWriteResult } from "@/data/servingBackend";
import { backend } from "@/services";
import { formatServingDate } from "@/shared/servingDates";
import { useBackWhileOpen } from "@/shared/useBackWhileOpen";
import { themedStyles } from "@/theme/themedStyles";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { alertWords } from "@/ui/alertWords";
import { Button } from "@/ui/Button";
import { Segmented } from "@/ui/Segmented";
import { Text } from "@/ui/Text";

import { sheetOutcome, sheetRequest, type SheetRequest } from "./sheet";
import { allWeeksLabel, alsoServe, attendeesFor, signupTitle, whoIsOn, type SignupChoice, type Who } from "./signupChoices";

type SignUp = Extract<SheetRequest, { kind: "signUp" }>;
type Change = Extract<SheetRequest, { kind: "change" }>;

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
  busy,
  onSave,
  onCancelDate,
}: {
  request: Change;
  busy: boolean;
  onSave: (who: Who) => void;
  onCancelDate: () => void;
}) {
  const { spouse } = request;
  const [who, setWho] = useState<Who>(() => whoIsOn(request.attendeeIds, request.userId, spouse.id));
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
  const colors = useColors();
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const content = [styles.content, Platform.OS === "android" && { paddingBottom: space.lg + insets.bottom }];
  const router = useRouter();
  const back = useBackWhileOpen();
  // Taken once: the team page clears nothing, and a second sheet replaces the request before it opens.
  const [request] = useState(() => sheetRequest.get());
  const [busy, setBusy] = useState(false);

  async function finish(write: Promise<ServingWriteResult>) {
    setBusy(true);
    const result = await write;
    setBusy(false);
    if (request) sheetOutcome.set({ teamId: request.teamId, result });
    back();
  }

  if (!request) {
    return (
      <ScrollView style={styles.page} contentContainerStyle={content}>
        <Text variant="body" color={colors.muted}>
          Choose a date on the team’s page to sign up.
        </Text>
        <Button kind="secondary" label="Close" onPress={() => router.back()} />
      </ScrollView>
    );
  }

  const { date, today, userId } = request;
  return (
    <ScrollView style={styles.page} contentContainerStyle={content}>
      <Text variant="title">
        {request.kind === "signUp"
          ? signupTitle(date, today, request.spouse?.name ?? null, request.extraDates)
          : formatServingDate(date, today)}
      </Text>
      {request.kind === "signUp" ? (
        <SignUpChoices
          request={request}
          busy={busy}
          onSubmit={(choice) =>
            void finish(
              backend.servingSignUp({
                teamId: request.teamId,
                date,
                attendeeIds: choice.includeSpouse && request.spouse ? [userId, request.spouse.id] : [userId],
                extraDates: choice.extraDates,
                today,
              }),
            )
          }
        />
      ) : (
        <ChangeChoices
          request={request}
          busy={busy}
          onSave={(who) => void finish(backend.servingChange(request.signupId, attendeesFor(who, userId, request.spouse.id)))}
          onCancelDate={() =>
            Alert.alert(
              ...alertWords(
                `Cancel your serving for ${formatServingDate(date, today)}?`,
                "That date will open back up for someone else.",
                "Cancel serving",
              ),
              [
                { text: "Keep serving", style: "cancel" },
                { text: "Cancel serving", style: "destructive", onPress: () => void finish(backend.servingCancel(request.signupId)) },
              ],
              { cancelable: true },
            )
          }
        />
      )}
    </ScrollView>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    page: { flexGrow: 0, backgroundColor: colors.paper },
    content: { padding: space.lg, paddingTop: space.xl, gap: space.lg },
  }),
);
