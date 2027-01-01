import { useRouter, type Href } from "expo-router";
import { StyleSheet } from "react-native";

import type { Gender } from "@/data/types";
import { useSetup } from "@/screens/setup/SetupContext";
import { LockedValue, StepIntro } from "@/screens/setup/parts";
import { space } from "@/theme/tokens";
import { AdaptiveRow } from "@/ui/AdaptiveRow";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Screen } from "@/ui/Screen";
import { Segmented } from "@/ui/Segmented";

const GENDERS: { value: Gender; label: string }[] = [
  { value: "male", label: "Male" },
  { value: "female", label: "Female" },
];

export default function GenderStep() {
  const { fields, change, locks } = useSetup();
  const router = useRouter();
  const next = () => router.push("/setup/contact" as Href);

  return (
    <Screen>
      <StepIntro
        step="Gender"
        intro="Lets people filter the directory by Male or Female. If a household or a Family section lists you as a child, your entry says Son or Daughter."
      />
      <Card>
        {locks.gender ? (
          <LockedValue label="Gender" value={GENDERS.find((option) => option.value === fields.gender)?.label ?? ""} />
        ) : (
          <Segmented<Gender | "">
            options={GENDERS}
            value={fields.gender ?? ""}
            // Choosing the chosen one again clears it.
            onChange={(value) => change({ gender: value === "" || value === fields.gender ? null : value })}
          />
        )}
      </Card>
      <AdaptiveRow style={styles.actions}>
        <Button
          kind="secondary"
          label="Skip"
          onPress={() => {
            change({ gender: null });
            next();
          }}
          style={styles.action}
        />
        <Button label="Continue" onPress={next} style={styles.action} testID="setup-continue" />
      </AdaptiveRow>
    </Screen>
  );
}

const styles = StyleSheet.create({
  actions: { gap: space.sm, alignItems: "stretch" },
  action: { flexGrow: 1 },
});
