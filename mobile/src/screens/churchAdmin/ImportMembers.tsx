import { Stack, useRouter } from "expo-router";
import { BarTitle } from "@/ui/BarTitle";
import { Icon, type IconName } from "@/ui/Icon";
import { useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";

import type { BulkInviteResult } from "@/data/churchSettingsBackend";
import { logError } from "@/log";
import { backend } from "@/services";
import { NETWORK_ERROR } from "@/shared/errorCopy";
import { BULK_INVITE_TOO_MANY, MAX_BULK_INVITES } from "@/shared/inviteLimits";
import { themedStyles } from "@/theme/themedStyles";
import { MIN_TARGET, radius, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { AdaptiveRow, adaptiveText } from "@/ui/AdaptiveRow";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";
import { Text } from "@/ui/Text";

import { AdminOnly } from "./AdminOnly";
import { pickCsvFile } from "./csvFile";
import { showDialog } from "./dialog";
import { importRows, invitesLabel, NOT_CSV, readImportFile, type ImportRow } from "./importRows";
import { useHoldBack } from "./useHoldBack";

const ROUTE = "/profile/admin/import";

type Sent = Extract<BulkInviteResult, { ok: true }>;

function CheckRow({
  label,
  detail,
  checked,
  disabled,
  badge,
  onPress,
  testID,
}: {
  label: string;
  detail?: string;
  checked: boolean;
  disabled?: boolean;
  badge?: string;
  onPress: () => void;
  testID?: string;
}) {
  const colors = useColors();
  const styles = useStyles();
  const [on, off]: IconName[] = Platform.OS === "android" ? ["checkboxChecked", "checkbox"] : ["checkCircleFilled", "circle"];
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={[label, detail, badge].filter(Boolean).join(", ")}
      accessibilityState={{ checked, disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
      testID={testID}
    >
      <Icon name={checked ? on : off} size={24} tintColor={disabled ? colors.muted : colors.clayText} />
      <AdaptiveRow style={styles.rowMain}>
        <View style={adaptiveText}>
          <Text variant="body">{label}</Text>
          {detail ? (
            <Text variant="caption" color={colors.muted}>
              {detail}
            </Text>
          ) : null}
        </View>
        {badge ? (
          <Text variant="caption" color={colors.muted}>
            {badge}
          </Text>
        ) : null}
      </AdaptiveRow>
    </Pressable>
  );
}

function Result({ result }: { result: Sent }) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <View accessible accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.result} testID="import-result">
      <Text variant="bodyStrong">
        Invites sent to {result.sent} {result.sent === 1 ? "member" : "members"}.
      </Text>
      {result.skipped > 0 ? <Text variant="body">{result.skipped} skipped because they already joined or were already invited.</Text> : null}
      {result.errors.length > 0 ? (
        <View style={styles.errors}>
          <Text variant="bodyStrong" color={colors.danger}>
            {result.errors.length} couldn&apos;t be sent:
          </Text>
          {result.errors.map((e) => (
            <Text key={e} variant="body" color={colors.danger}>
              {e}
            </Text>
          ))}
        </View>
      ) : null}
    </View>
  );
}

function Form() {
  const colors = useColors();
  const styles = useStyles();
  const router = useRouter();
  const [rows, setRows] = useState<ImportRow[]>([]);
  const [headers, setHeaders] = useState<string[]>([]);
  const [emailColumn, setEmailColumn] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [sending, setSending] = useState(false);
  useHoldBack(sending);
  const [result, setResult] = useState<Sent | null>(null);
  // The toolbar button stays live for a tap that lands before it shows as disabled.
  const busy = useRef(false);
  // A second tap while the confirmation is up would queue a second one behind it.
  const asking = useRef(false);

  const selected = rows.filter((r) => r.selected);
  const newRows = rows.filter((r) => r.status === "new");
  const allNewSelected = newRows.length > 0 && newRows.every((r) => r.selected);

  async function choose() {
    if (busy.current) return;
    busy.current = true;
    setReading(true);
    try {
      const picked = await pickCsvFile();
      if (picked.kind === "cancelled") return;
      setResult(null);
      setRows([]);
      setHeaders([]);
      setEmailColumn(null);
      if (picked.kind === "notCsv") return setProblem(NOT_CSV);
      if (picked.kind === "failed") return setProblem("Couldn't open this file. Choose it again.");
      const read = readImportFile(picked.text);
      setHeaders(read.headers);
      if (!read.ok) return setProblem(read.message);
      let joined: Set<string>;
      try {
        joined = await backend.churchMemberEmails();
      } catch {
        return setProblem("Couldn't check who has already joined. Choose the file again.");
      }
      setProblem(null);
      setEmailColumn(read.emailColumn);
      setRows(importRows(read.candidates, joined));
    } catch (error) {
      logError("CSV file could not be read", error, { route: ROUTE, step: "read_csv" });
      setProblem("Couldn't open this file. Choose it again.");
    } finally {
      busy.current = false;
      setReading(false);
    }
  }

  async function sendNow(emails: string[]) {
    if (busy.current) return;
    busy.current = true;
    setSending(true);
    setResult(null);
    try {
      const answer = await backend.inviteBulk(emails);
      if (!answer.ok) {
        showDialog(answer.message);
        return;
      }
      setResult(answer);
    } catch {
      showDialog(NETWORK_ERROR);
    } finally {
      busy.current = false;
      setSending(false);
    }
  }

  function send() {
    if (busy.current || asking.current) return;
    if (selected.length === 0) {
      showDialog("Select at least one member to invite.");
      return;
    }
    if (selected.length > MAX_BULK_INVITES) {
      showDialog(BULK_INVITE_TOO_MANY);
      return;
    }
    const emails = selected.map((r) => r.email);
    // An email can't be taken back once it goes, so the count is confirmed first.
    asking.current = true;
    showDialog(
      `${invitesLabel(emails.length)}?`,
      "Each person gets an email invite to join. Anyone who has already joined or been invited is skipped.",
      [
        { text: "Cancel", style: "cancel", onPress: () => (asking.current = false) },
        {
          text: invitesLabel(emails.length),
          onPress: () => {
            asking.current = false;
            void sendNow(emails);
          },
        },
      ],
      { onDismiss: () => (asking.current = false) },
    );
  }

  function toggleRow(email: string) {
    setRows((prev) => prev.map((r) => (r.email === email ? { ...r, selected: !r.selected } : r)));
  }

  function toggleAll() {
    const next = !allNewSelected;
    setRows((prev) => prev.map((r) => ({ ...r, selected: r.status === "new" ? next : false })));
  }

  return (
    <>
      {/* Closed mid-send, the send's own result would land on a screen that is gone. */}
      <Stack.Screen options={{ title: "Import members", ...(Platform.OS === "android" && { headerTitle: BarTitle }), gestureEnabled: !sending }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button disabled={sending} onPress={() => router.back()}>
          Cancel
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      {/* The count is in the preview and the confirmation: in the header it leaves the title no room. */}
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button variant="done" disabled={sending || reading || selected.length === 0} onPress={send}>
          {sending ? "Sending…" : "Send"}
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Screen>
        <Text variant="callout" color={colors.muted}>
          Choose a CSV with an email column and send each new member an invite to join.
        </Text>
        <Button
          kind="secondary"
          label={reading ? "Reading the file…" : "Choose a CSV file"}
          accessibilityHint="Opens Files. The file needs a column named Email."
          disabled={reading || sending}
          onPress={() => void choose()}
          testID="import-choose"
        />
        {problem ? (
          <View accessible accessibilityRole="alert" style={styles.problem} testID="import-problem">
            <Text variant="bodyStrong">Couldn&apos;t read this file.</Text>
            <Text variant="body">{problem}</Text>
            {headers.length > 0 ? (
              <Text variant="callout" color={colors.subtle}>
                Columns in this file: {headers.join(", ")}
              </Text>
            ) : null}
          </View>
        ) : null}
        {result ? <Result result={result} /> : null}
        {rows.length > 0 ? (
          <>
            <Card style={styles.summary}>
              <Text variant="bodyStrong" testID="import-summary">
                {rows.length} {rows.length === 1 ? "contact" : "contacts"} found: {newRows.length} new
                {rows.length - newRows.length > 0 ? `, ${rows.length - newRows.length} already joined` : ""}
              </Text>
              <Text variant="callout" color={colors.muted}>
                Email column: {emailColumn}
              </Text>
              <Text variant="callout" color={colors.muted} testID="import-selected">
                {selected.length} selected to invite.
              </Text>
              <Text variant="callout" color={colors.muted}>
                Send up to {MAX_BULK_INVITES} invites at a time.
              </Text>
            </Card>
            <RowGroup>
              <CheckRow
                label="Select all new members"
                checked={allNewSelected}
                disabled={newRows.length === 0 || sending}
                onPress={toggleAll}
                testID="import-select-all"
              />
              {rows.map((row) => (
                <CheckRow
                  key={row.email}
                  label={row.name || row.email}
                  detail={row.name ? row.email : undefined}
                  checked={row.selected}
                  disabled={row.status === "existing" || sending}
                  badge={row.status === "existing" ? "Already a member" : "New"}
                  onPress={() => toggleRow(row.email)}
                  testID={`import-row-${row.email}`}
                />
              ))}
            </RowGroup>
          </>
        ) : null}
      </Screen>
    </>
  );
}

/** Import members: a CSV from Files, checked and sent through the web's own Import members route. */
export function ImportMembers() {
  return (
    <AdminOnly>
      <Form />
    </AdminOnly>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    row: {
      minHeight: MIN_TARGET + 8,
      flexDirection: "row",
      alignItems: "center",
      gap: space.md,
      paddingHorizontal: space.lg,
      paddingVertical: space.md,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.hairline,
    },
    rowMain: { ...adaptiveText, alignItems: "center", gap: space.sm },
    pressed: { backgroundColor: colors.panel },
    summary: { gap: space.xs },
    problem: { gap: space.xs, borderRadius: radius.md, padding: space.lg, backgroundColor: colors.dangerTint },
    result: { gap: space.xs, borderRadius: radius.md, padding: space.lg, backgroundColor: colors.successTint },
    errors: { gap: 2 },
  }),
);
