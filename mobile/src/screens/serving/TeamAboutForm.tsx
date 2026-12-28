import { useLocalSearchParams } from "expo-router";
import { useState } from "react";

import { useGroup } from "@/member/GroupContext";
import { backend } from "@/services";
import { TEAM_PAGE_COPY as COPY, aboutProblem } from "@/shared/teamPage";
import { useLoad } from "@/shared/useLoad";
import { Card } from "@/ui/Card";
import { Button } from "@/ui/Button";
import { Field } from "@/ui/Field";
import { Loading } from "@/ui/States";
import { Text } from "@/ui/Text";
import { curly } from "@/screens/calendar/curly";

import { TeamPageForm } from "./TeamPageForm";

const ROUTE = "/g/[groupId]/group/serving/team-about";

/** Writes, changes and clears a team's About. */
export function TeamAboutForm() {
  const { teamId } = useLocalSearchParams<{ teamId: string }>();
  const { viewer, group } = useGroup();
  const { state, reload } = useLoad(() => backend.teamReading(viewer, teamId), [group.groupId, teamId], ROUTE);
  // Null until something is typed, so the form starts from what is stored.
  const [draft, setDraft] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const about = state.status === "ready" ? state.data.about : null;
  const text = draft ?? about?.text ?? "";
  const dirty = draft !== null && draft.trim() !== (about?.text ?? "").trim();

  return (
    <TeamPageForm
      title={COPY.editAbout}
      saveLabel={COPY.save}
      dirty={dirty}
      ready={!!about}
      failed={COPY.aboutNotSaved}
      save={() => {
        const found = aboutProblem(text);
        setProblem(found);
        return found ? null : backend.teamSaveAbout(teamId, text);
      }}
    >
      {(busy) =>
        about ? (
          <Field
            label={COPY.about}
            value={text}
            onChangeText={(value) => {
              setDraft(value);
              setProblem(null);
            }}
            error={problem}
            multiline
            autoFocus
            editable={!busy}
            testID="team-about-text"
          />
        ) : state.status === "loading" ? (
          <Loading rows={2} label="Loading About" />
        ) : (
          // What is stored is unknown, so saving now could replace it unseen.
          <Card accessibilityRole="alert">
            <Text variant="callout">{curly(COPY.aboutNotLoaded)}</Text>
            <Button kind="secondary" label="Try again" onPress={reload} />
          </Card>
        )
      }
    </TeamPageForm>
  );
}
