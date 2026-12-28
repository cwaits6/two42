import { randomUUID } from "expo-crypto";
import { useLocalSearchParams } from "expo-router";
import { useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import type { WriteResult } from "@/data/backend";
import { backend } from "@/services";
import { TEAM_PAGE_COPY as COPY, linkProblem, titleProblem } from "@/shared/teamPage";
import { colors, space } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { Field } from "@/ui/Field";
import { Text } from "@/ui/Text";

import { pickPdf } from "./pickPdf";
import { TeamPageForm } from "./TeamPageForm";

const HEADINGS = { link: COPY.addLink, pdf: COPY.addPdf, title: COPY.editTitle } as const;
const FAILED = { link: COPY.linkNotAdded, pdf: COPY.pdfNotAdded, title: COPY.titleNotSaved } as const;

const PICK_PROBLEMS = { picked: null, tooLarge: COPY.pdfTooLarge, notPdf: COPY.notPdf, failed: COPY.pdfNotAdded } as const;

/** `id` is the one the file is sent under, so trying again never lists it twice. */
type Chosen = { id: string; name: string; pdf: ArrayBuffer; sent: boolean };

/** Adds a link or a PDF, or changes an item's title. An item's address or file never changes. */
export function TeamItemForm() {
  const params = useLocalSearchParams<{ teamId: string; kind: "link" | "pdf" | "title"; itemId?: string; title?: string }>();
  const { teamId, kind } = params;
  const stored = params.title ?? "";
  const [title, setTitle] = useState(stored);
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
    setChosen(picked.kind === "picked" ? { id: randomUUID(), name: picked.name, pdf: picked.pdf, sent: false } : null);
    setProblems((p) => ({ ...p, target: PICK_PROBLEMS[picked.kind] }));
  }

  function save(): Promise<WriteResult> | null {
    const found = {
      title: titleProblem(title),
      target: kind === "link" ? linkProblem(url) : kind === "pdf" && !chosen ? (problems.target ?? COPY.notPdf) : null,
    };
    setProblems(found);
    if (found.title || found.target) return null;
    if (kind === "link") return backend.teamAddLink(teamId, { title: title.trim(), url: url.trim() });
    if (kind === "title") return backend.teamRenameItem(params.itemId ?? "", title.trim());
    const { id, pdf, sent } = chosen!;
    setChosen({ ...chosen!, sent: true });
    return backend.teamAddPdf(teamId, { id, title: title.trim(), pdf, again: sent });
  }

  return (
    <TeamPageForm
      title={HEADINGS[kind]}
      saveLabel={kind === "title" ? COPY.save : HEADINGS[kind]}
      dirty={title.trim() !== stored.trim() || !!url.trim() || !!chosen}
      failed={FAILED[kind]}
      save={save}
    >
      {(busy) => (
        <>
          <Field
            label={COPY.title}
            value={title}
            onChangeText={(value) => {
              setTitle(value);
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
      )}
    </TeamPageForm>
  );
}

const styles = StyleSheet.create({ field: { gap: space.xs } });
