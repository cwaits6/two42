import { randomUUID } from "expo-crypto";
import { useLocalSearchParams } from "expo-router";
import { useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import type { WriteResult } from "@/data/backend";
import { useGroup } from "@/member/GroupContext";
import { curly } from "@/screens/calendar/curly";
import { backend } from "@/services";
import { TEAM_PAGE_COPY as COPY, linkAddress, linkProblem, titleProblem } from "@/shared/teamPage";
import { useLoad } from "@/shared/useLoad";
import { colors, space } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Field } from "@/ui/Field";
import { Empty, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

import { pickPdf } from "./pickPdf";
import { TeamPageForm } from "./TeamPageForm";

const ROUTE = "/g/[groupId]/group/serving/team-item";

const HEADINGS = { link: COPY.addLink, pdf: COPY.addPdf, title: COPY.editTitle } as const;
const FAILED = { link: COPY.linkNotAdded, pdf: COPY.pdfNotAdded, title: COPY.titleNotSaved } as const;

const PICK_PROBLEMS = { picked: null, tooLarge: COPY.pdfTooLarge, notPdf: COPY.notPdf, failed: COPY.pdfNotAdded } as const;

/** `id` is the one the file is sent under, so trying again never lists it twice. */
type Chosen = { id: string; name: string; pdf: ArrayBuffer };

/** Adds a link or a PDF, or changes an item's title. An item's address or file never changes. */
export function TeamItemForm() {
  const params = useLocalSearchParams<{ teamId: string; kind: "link" | "pdf" | "title"; itemId?: string }>();
  const { teamId, kind } = params;
  const { viewer, group } = useGroup();
  // Only a title being changed has something stored to start from.
  const { state, reload } = useLoad(
    () => (kind === "title" ? backend.teamReading(viewer, teamId) : Promise.resolve(null)),
    [group.groupId, teamId, kind],
    ROUTE,
  );
  const items = state.status === "ready" ? state.data?.items : null;
  const stored = kind === "title" ? items?.find((item) => item.id === params.itemId)?.title : "";
  // Null until something is typed, so the form starts from what is stored.
  const [draft, setDraft] = useState<string | null>(null);
  const title = draft ?? stored ?? "";
  const [url, setUrl] = useState("");
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const [problems, setProblems] = useState<{ title?: string | null; target?: string | null }>({});
  const choosing = useRef(false);

  async function choose() {
    if (choosing.current) return;
    choosing.current = true;
    const picked = await pickPdf();
    choosing.current = false;
    if (picked.kind === "cancelled") return;
    setChosen(picked.kind === "picked" ? { id: randomUUID(), name: picked.name, pdf: picked.pdf } : null);
    setProblems((p) => ({ ...p, target: PICK_PROBLEMS[picked.kind] }));
  }

  function save(): Promise<WriteResult> | null {
    const found = {
      title: titleProblem(title),
      target: kind === "link" ? linkProblem(url) : kind === "pdf" && !chosen ? (problems.target ?? COPY.notPdf) : null,
    };
    setProblems(found);
    if (found.title || found.target) return null;
    if (kind === "link") return backend.teamAddLink(teamId, { title: title.trim(), url: linkAddress(url) });
    if (kind === "title") return backend.teamRenameItem(params.itemId ?? "", title.trim());
    const { id, pdf } = chosen!;
    return backend.teamAddPdf(teamId, { id, title: title.trim(), pdf });
  }

  return (
    <TeamPageForm
      title={HEADINGS[kind]}
      saveLabel={kind === "title" ? COPY.save : HEADINGS[kind]}
      dirty={title.trim() !== (stored ?? "").trim() || !!url.trim() || !!chosen}
      ready={stored !== undefined}
      failed={FAILED[kind]}
      save={save}
    >
      {(busy) =>
        stored === undefined ? (
          state.status === "loading" ? (
            <Loading rows={1} label="Loading the title" />
          ) : items ? (
            <Empty message="This item has been deleted." />
          ) : (
            // What is stored is unknown, so saving now could replace it unseen.
            <Card accessibilityRole="alert">
              <Text variant="callout">{curly(COPY.filesNotLoaded)}</Text>
              <Button kind="secondary" label="Try again" onPress={reload} />
            </Card>
          )
        ) : (
        <>
          <Field
            label={COPY.title}
            value={title}
            onChangeText={(value) => {
              setDraft(value);
              setProblems((p) => ({ ...p, title: null }));
            }}
            error={problems.title}
            editable={!busy}
            autoFocus
            testID="team-item-title"
          />
          {kind === "link" ? (
            <Field
              label={COPY.link}
              value={url}
              onChangeText={(value) => {
                setUrl(value);
                setProblems((p) => ({ ...p, target: null }));
              }}
              error={problems.target}
              editable={!busy}
              autoCapitalize="none"
              autoCorrect={false}
              inputMode="url"
              textContentType="URL"
              testID="team-item-link"
            />
          ) : null}
          {kind === "pdf" ? (
            <View style={styles.field}>
              <Text variant="label" color={colors.subtle}>
                {COPY.pdf}
              </Text>
              {chosen ? (
                <Text variant="bodyStrong" testID="team-item-pdf-name">
                  {chosen.name}
                </Text>
              ) : null}
              <Button
                kind="secondary"
                label="Choose a PDF"
                disabled={busy}
                accessibilityHint={problems.target ?? undefined}
                onPress={() => void choose()}
                testID="team-item-choose-pdf"
              />
              {problems.target ? (
                <Text variant="caption" color={colors.danger}>
                  {problems.target}
                </Text>
              ) : null}
            </View>
          ) : null}
        </>
        )
      }
    </TeamPageForm>
  );
}

const styles = StyleSheet.create({ field: { gap: space.xs } });
