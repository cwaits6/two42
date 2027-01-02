import { useMemo, useRef, useState } from "react";
import { AccessibilityInfo, Keyboard, StyleSheet, View } from "react-native";

import type { WriteResult } from "@/data/backend";
import { backend } from "@/services";
import { failureMessage } from "@/shared/errorCopy";
import { matchingAccounts, MAX_RESULTS, type LinkAccountCandidate } from "@/shared/linkToAccount";
import { useBackWhileOpen } from "@/shared/useBackWhileOpen";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Field } from "@/ui/Field";
import { Row, RowGroup } from "@/ui/Row";
import { Text } from "@/ui/Text";

import { FormFrame } from "./FormFrame";

export const LINK_TITLE = "Link to account";

/**
 * Asks an account holder to take over a member without an account. Nothing moves here: the
 * account holder confirms by email first.
 */
export function LinkToAccount({
  groupId,
  member,
  accounts,
  onSent,
}: {
  groupId: string;
  member: { id: string; name: string };
  accounts: LinkAccountCandidate[];
  /** Called with the notice for the page beneath, before this one closes. */
  onSent: (notice: string) => void;
}) {
  const colors = useColors();
  const back = useBackWhileOpen();
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<LinkAccountCandidate | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  // Accounts with the same name can't be told apart by typing more, so Show more reaches every match.
  const [limit, setLimit] = useState(MAX_RESULTS);
  const matches = useMemo(() => matchingAccounts(accounts, query), [accounts, query]);
  const shown = matches.slice(0, limit);

  async function send() {
    if (!chosen || sending.current) return;
    sending.current = true;
    setBusy(true);
    setError(null);
    const result = await backend
      .requestLink(groupId, member.id, chosen.id)
      .catch((): WriteResult => ({ ok: false, message: failureMessage("send the request", "network") }));
    sending.current = false;
    if (result.ok) {
      onSent(`Request sent. ${chosen.name} confirms by email before anything moves.`);
      if (!back()) setBusy(false);
      return;
    }
    setError(result.message);
    setBusy(false);
    AccessibilityInfo.announceForAccessibility(result.message);
  }

  return (
    <FormFrame title={LINK_TITLE} busy={busy}>
      <Text variant="body" color={colors.muted}>
        {`For when ${member.name} already has a two42 account. Choose their account. They get an email and must confirm before anything moves.`}
      </Text>
      {chosen ? (
        <Card>
          <View accessible style={styles.chosen}>
            <Text variant="callout" color={colors.muted}>
              Account
            </Text>
            <Text variant="bodyStrong">{chosen.name}</Text>
          </View>
          <Button kind="secondary" label="Change" disabled={busy} onPress={() => {
              setChosen(null);
              setError(null);
            }}
            testID="link-account-change" />
        </Card>
      ) : (
        <>
          <Field
            label="Search by name"
            value={query}
            onChangeText={(value) => {
              setQuery(value);
              setLimit(MAX_RESULTS);
              setError(null);
            }}
            autoComplete="off"
            autoCorrect={false}
            returnKeyType="search"
            testID="link-account-search"
          />
          {query.trim() && shown.length === 0 ? (
            <Text variant="body" color={colors.muted} accessibilityLiveRegion="polite">
              No account matches that name.
            </Text>
          ) : null}
          {shown.length > 0 ? (
            <RowGroup>
              {shown.map((account) => (
                <Row
                  key={account.id}
                  label={account.name}
                  onPress={() => {
                    Keyboard.dismiss();
                    setChosen(account);
                    setError(null);
                  }}
                  testID={`link-account-${account.id}`}
                />
              ))}
            </RowGroup>
          ) : null}
          {matches.length > shown.length ? (
            <>
              <Text variant="body" color={colors.muted}>
                Keep typing to narrow the list.
              </Text>
              <Button kind="secondary" label="Show more" onPress={() => setLimit((n) => n + MAX_RESULTS)} testID="link-account-more" />
            </>
          ) : null}
        </>
      )}
      {error ? (
        <Text variant="body" color={colors.danger} accessibilityRole="alert" testID="link-account-failure">
          {error}
        </Text>
      ) : null}
      <Button label={busy ? "Sending…" : "Send request"} busy={busy} disabled={!chosen} onPress={() => void send()} testID="link-account-send" />
    </FormFrame>
  );
}

const styles = StyleSheet.create({
  chosen: { gap: space.xs },
});
