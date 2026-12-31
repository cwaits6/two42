import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useRef, useState } from "react";
import { Alert, StyleSheet, View, type TextInputInstance } from "react-native";

import { useGroup } from "@/member/GroupContext";
import { backend } from "@/services";
import { useLoad } from "@/shared/useLoad";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { ColorPickerField } from "@/ui/ColorPickerField";
import { Field } from "@/ui/Field";
import { FormTitle } from "@/ui/FormTitle";
import { useReadOutOnAndroid } from "@/ui/readOut";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";
import { stay, useFormBack } from "@/ui/useFormBack";

import { DEFAULT_LABEL_COLOR, pickedColor } from "./labelColor";
import { LabelDot } from "./LabelDot";
import { labelSaved } from "./peopleChanges";

type Draft = { name: string; color: string | null };

/** Add label, or Edit label when opened with a label's id. */
export function LabelForm() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { viewer, group } = useGroup();
  const { state, reload } = useLoad(
    () => (id ? backend.groupLabels(viewer, group.groupId) : Promise.resolve([])),
    [group.groupId, id],
    "/g/[groupId]/settings/labels",
  );
  const title = id ? "Edit label" : "Add label";
  if (!id) return <LabelFields title={title} initial={{ name: "", color: DEFAULT_LABEL_COLOR }} />;
  const label = state.status === "ready" ? state.data.find((l) => l.id === id) : undefined;
  if (label) return <LabelFields title={title} labelId={label.id} initial={{ name: label.name, color: label.color }} />;
  return (
    <>
      <Stack.Screen options={{ title }} />
      <CancelOnly />
      <Screen>
        <FormTitle title={title} />
        {state.status === "loading" ? <Loading rows={1} label="Loading the label" /> : null}
        {state.status === "failed" ? <Failed what="the label" reference={state.reference} onRetry={reload} /> : null}
        {state.status === "ready" ? <Empty message="This label was deleted." /> : null}
      </Screen>
    </>
  );
}

function CancelOnly() {
  const router = useRouter();
  return (
    <Stack.Toolbar placement="left">
      <Stack.Toolbar.Button onPress={() => router.back()}>Cancel</Stack.Toolbar.Button>
    </Stack.Toolbar>
  );
}

function LabelFields({ title, labelId, initial }: { title: string; labelId?: string; initial: Draft }) {
  const colors = useColors();
  const { viewer, group } = useGroup();
  const router = useRouter();
  const [draft, setDraft] = useState<Draft>(initial);
  const [nameError, setNameError] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const nameInput = useRef<TextInputInstance>(null);
  const dirty = draft.name !== initial.name || draft.color !== initial.color;

  function cancel() {
    if (!dirty || busy) {
      router.back();
      return;
    }
    Alert.alert("Leave without saving?", "Your changes to this label will be lost.", [
      { text: "Keep editing", style: "cancel" },
      { text: "Leave without saving", style: "destructive", onPress: () => router.back() },
    ]);
  }

  useFormBack(busy ? stay : cancel);
  useReadOutOnAndroid(failure);

  async function save() {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setFailure(null);
    const write = labelId
      ? backend.saveLabel(viewer, group.groupId, labelId, draft.name, draft.color)
      : backend.addLabel(viewer, group.groupId, draft.name, draft.color);
    const result = await write.catch(() => ({
      ok: false as const,
      message: labelId ? "Couldn't save the label. Try again." : "Couldn't add the label. Try again.",
      field: undefined,
    }));
    saving.current = false;
    setBusy(false);
    if (result.ok) {
      labelSaved.leave(labelId ? "Label saved." : "Label added.");
      router.back();
      return;
    }
    if (result.field === "name") {
      setNameError(result.message);
      nameInput.current?.focus();
    } else setFailure(result.message);
  }

  return (
    <>
      <Stack.Screen options={{ title, gestureEnabled: !busy && !dirty }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button disabled={busy} onPress={cancel}>
          Cancel
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button variant="done" disabled={busy} onPress={() => void save()}>
          {labelId ? "Save" : "Add"}
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Screen>
        <FormTitle title={title} />
        {failure ? (
          <Text variant="callout" color={colors.danger} accessibilityRole="alert" testID="label-failure">
            {failure}
          </Text>
        ) : null}
        <Field
          ref={nameInput}
          label="Label name *"
          value={draft.name}
          onChangeText={(name) => {
            setDraft((held) => ({ ...held, name }));
            setNameError(null);
          }}
          placeholder="Tuesday table"
          autoFocus={!labelId}
          maxLength={100}
          editable={!busy}
          error={nameError}
          testID="label-name"
        />
        <Card style={styles.color}>
          <View style={styles.colorRow}>
            <LabelDot color={draft.color} />
            {/* A color picked mid-save would be dropped when the save closes the form. */}
            <ColorPickerField
              style={styles.picker}
              disabled={busy}
              selection={draft.color ?? DEFAULT_LABEL_COLOR}
              saved={initial.color}
              unset={draft.color === null}
              onSelectionChange={(value) => {
                const color = pickedColor(value);
                if (color && !saving.current) setDraft((held) => ({ ...held, color }));
              }}
            />
          </View>
          <Button
            kind="secondary"
            label="No color"
            disabled={busy || draft.color === null}
            onPress={() => setDraft((held) => ({ ...held, color: null }))}
          />
          {draft.color === null ? (
            <Text variant="callout" color={colors.muted}>
              This label has no color. Choose one above to add it.
            </Text>
          ) : null}
        </Card>
        <Text variant="caption" color={colors.muted}>
          * Required
        </Text>
      </Screen>
    </>
  );
}

const styles = StyleSheet.create({
  color: { gap: space.md },
  colorRow: { flexDirection: "row", alignItems: "center", gap: space.md, minHeight: 44 },
  picker: { flex: 1 },
});
