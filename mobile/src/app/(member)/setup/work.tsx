import { Stack, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Alert, BackHandler } from "react-native";

import { useMember } from "@/member/MemberContext";
import { useSetup } from "@/screens/setup/SetupContext";
import { Failure, StepIntro } from "@/screens/setup/parts";
import { CLAIMED_BIRTHDAY_KEPT, setupSave } from "@/screens/setupForm";
import { backend } from "@/services";
import { SETUP_FAILED } from "@/shared/familyLinks";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Field } from "@/ui/Field";
import { Screen } from "@/ui/Screen";

// How long Finish setup stays busy while the member is read again. Past it the
// button works again, so a failed read never leaves the member stuck here.
const REREAD_WAIT_MS = 10_000;

export default function Work() {
  const { viewer, profile, fields, change, locks, household, family, people, stored, markStored, setJoinStored, anniversary } = useSetup();
  const { reload } = useMember();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const waiting = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (waiting.current) clearTimeout(waiting.current);
    },
    [],
  );

  // Android's Back ignores the options below. Preventing removal instead would also stop setup opening Home.
  useEffect(() => {
    if (!busy) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => true);
    return () => subscription.remove();
  }, [busy]);

  async function finish() {
    if (!household || (household.joined && !household.relationship)) {
      router.back();
      return;
    }
    setBusy(true);
    setFailure(null);
    if (!saved) {
      const result = await backend.finishSetup(
        viewer,
        { ...setupSave(fields, profile, locks, household, people, stored, anniversary), family },
      );
      if (!result.ok) {
        // People are stored only after the join, so once any are it stays held.
        if (result.profileSaved !== null) setJoinStored(household.joined && (result.profileSaved || stored.size > 0));
        if (result.peopleSaved) markStored(people.map((person) => person.key));
        setFailure(result.message);
        setBusy(false);
        return;
      }
      setSaved(true);
      // This screen's own record of the save is lost if the member goes back before the reread ends setup.
      setJoinStored(household.joined);
      markStored(people.map((person) => person.key));
      const also = [result.birthdayKept && CLAIMED_BIRTHDAY_KEPT, result.familyFailed && SETUP_FAILED].filter(Boolean);
      if (also.length > 0) Alert.alert("Profile set up.", also.join(" "));
    }
    // Setup is left by the member read: once it says setup is finished, the app opens Home.
    reload();
    waiting.current = setTimeout(() => setBusy(false), REREAD_WAIT_MS);
  }

  // Once stored, a retry only reads the member again, so a later edit would be dropped.
  const editable = !busy && !saved;

  return (
    <Screen>
      {/* The household and relationship being saved can't be changed on the step behind this one. */}
      <Stack.Screen options={{ gestureEnabled: !busy, headerBackVisible: !busy }} />
      <StepIntro
        step="Work"
        intro="Sharing what you do helps people in your groups find help from someone they know."
      />
      <Card>
        <Field
          label="Occupation"
          value={fields.occupation}
          onChangeText={(occupation) => change({ occupation })}
          editable={editable}
          testID="setup-occupation"
        />
        <Field
          label="Employer"
          value={fields.employer}
          onChangeText={(employer) => change({ employer })}
          editable={editable}
        />
      </Card>
      <Failure message={failure} />
      <Button label={busy ? "Saving…" : "Finish setup"} busy={busy} onPress={finish} testID="setup-finish" />
    </Screen>
  );
}
