import { useRef, useState } from "react";
import { AccessibilityInfo, StyleSheet, TextInput, View, type TextInputInstance } from "react-native";

import { parseGiveAmount, type ResolvedMethod } from "@/shared/givingMethods";
import { themedStyles } from "@/theme/themedStyles";
import { fonts, MIN_TARGET, radius, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Button } from "@/ui/Button";
import { Text } from "@/ui/Text";

import { copyHandle, openMethodLink, openVenmo, openVenmoWebsite } from "./giveActions";

/**
 * One way to pay into a fund. Venmo opens a payment for the fund in its app;
 * PayPal and Cash App open at the recipient; Zelle and Apple / Google Pay have
 * no link to open, so the account is copied. Nothing is paid inside this app.
 */
export function GiveMethod({ resolved, fundName }: { resolved: ResolvedMethod; fundName: string }) {
  const colors = useColors();
  const styles = useStyles();
  const { meta, handle } = resolved;
  // The stored account may already begin with the prefix.
  const shown = meta.prefix && handle.toLowerCase().startsWith(meta.prefix.toLowerCase()) ? handle.slice(meta.prefix.length) : handle;
  return (
    <View style={styles.frame} testID={`give-method-${meta.key}`}>
      <View>
        <Text variant="bodyStrong">{meta.name}</Text>
        <Text variant="body" color={colors.muted} selectable>
          {`${meta.prefix}${shown}`}
        </Text>
      </View>
      {meta.kind === "pay" ? <VenmoAction resolved={resolved} fundName={fundName} /> : null}
      {meta.kind === "link" ? <LinkAction resolved={resolved} /> : null}
      {/* Keyed by the account, so "Copied" never carries over to one the clipboard doesn't hold. */}
      {meta.kind === "copy" ? <CopyAction key={handle} resolved={resolved} /> : null}
    </View>
  );
}

function LinkAction({ resolved }: { resolved: ResolvedMethod }) {
  const colors = useColors();
  const [failed, setFailed] = useState(false);
  return (
    <>
      <Button
        kind="secondary"
        label={resolved.meta.verb}
        accessibilityHint={`Leaves two42 for ${resolved.meta.name}`}
        onPress={async () => setFailed((await openMethodLink(resolved)) === "not-opened")}
      />
      {failed ? (
        <Text variant="callout" color={colors.danger} accessibilityRole="alert">
          {`${resolved.meta.name} didn't open.`}
        </Text>
      ) : null}
    </>
  );
}

function CopyAction({ resolved }: { resolved: ResolvedMethod }) {
  const colors = useColors();
  const { meta, handle } = resolved;
  const [result, setResult] = useState<"copied" | "failed" | null>(null);
  async function copy() {
    const copied = await copyHandle(handle);
    setResult(copied ? "copied" : "failed");
    AccessibilityInfo.announceForAccessibility(
      copied ? `Copied ${handle}. Paste it in ${meta.name} to send.` : `Couldn't copy ${handle}. Enter it in ${meta.name} yourself.`,
    );
  }
  return (
    <>
      <Button kind="secondary" label="Copy" accessibilityHint={`Copies the ${meta.name} account`} onPress={copy} />
      {result === "copied" ? (
        <View>
          <Text variant="callout" color={colors.success}>{`Copied ${handle}`}</Text>
          <Text variant="callout" color={colors.muted}>{`Paste it in ${meta.name} to send.`}</Text>
        </View>
      ) : null}
      {result === "failed" ? (
        <Text variant="callout" color={colors.danger}>{`Couldn't copy ${handle}. Enter it in ${meta.name} yourself.`}</Text>
      ) : null}
    </>
  );
}

/** An optional amount and the app link, with Venmo's website for a phone without the app. The amount is never stored. */
function VenmoAction({ resolved, fundName }: { resolved: ResolvedMethod; fundName: string }) {
  const colors = useColors();
  const styles = useStyles();
  const input = useRef<TextInputInstance>(null);
  const [typed, setTyped] = useState("");
  const [showError, setShowError] = useState(false);
  const [notOpened, setNotOpened] = useState(false);
  const [websiteFailed, setWebsiteFailed] = useState(false);
  const parsed = parseGiveAmount(typed);
  const error = showError && !parsed.ok ? parsed.error : null;

  /** The checked amount, or undefined after pointing at a bad one: a bad amount opens nothing. */
  function amount(): string | null | undefined {
    if (parsed.ok) return parsed.amount;
    setShowError(true);
    input.current?.focus();
    return undefined;
  }
  async function openApp() {
    const checked = amount();
    if (checked === undefined) return;
    setWebsiteFailed(false);
    setNotOpened((await openVenmo(resolved.handle, fundName, checked)) === "not-opened");
  }
  async function openWebsite() {
    const checked = amount();
    if (checked === undefined) return;
    setWebsiteFailed(false);
    setWebsiteFailed((await openVenmoWebsite(resolved.handle, fundName, checked)) === "not-opened");
  }

  return (
    <>
      <View style={styles.field}>
        <Text variant="label" color={colors.subtle}>
          Amount
        </Text>
        <View style={[styles.inputBox, !!error && styles.invalid]}>
          <Text variant="body" color={colors.muted} accessible={false} importantForAccessibility="no">
            $
          </Text>
          <TextInput
            ref={input}
            testID="give-venmo-amount"
            accessibilityLabel="Amount in dollars"
            accessibilityHint={error ?? "Optional"}
            keyboardType="decimal-pad"
            autoComplete="off"
            placeholder="0.00"
            placeholderTextColor={colors.muted}
            value={typed}
            onChangeText={(text) => {
              setTyped(text);
              if (parseGiveAmount(text).ok) setShowError(false);
            }}
            onBlur={() => setShowError(true)}
            style={styles.input}
          />
        </View>
        {error ? (
          <Text variant="caption" color={colors.danger} accessibilityRole="alert">
            {error}
          </Text>
        ) : null}
      </View>
      <Button
        kind="secondary"
        label={resolved.meta.verb}
        accessibilityHint="Leaves two42 for Venmo"
        onPress={openApp}
      />
      {notOpened ? (
        <>
          <Text variant="callout" color={colors.muted} accessibilityRole="alert">
            {"Venmo didn't open. If the app isn't on this phone, use Venmo's website instead."}
          </Text>
          <Button kind="secondary" label="Open Venmo's website" onPress={openWebsite} />
          {websiteFailed ? (
            <Text variant="callout" color={colors.danger} accessibilityRole="alert">
              {"Venmo's website didn't open. Try again."}
            </Text>
          ) : null}
        </>
      ) : null}
    </>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    frame: {
      gap: space.md,
      padding: space.lg,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: colors.hairline,
      backgroundColor: colors.card,
    },
    field: { gap: space.xs },
    inputBox: {
      minHeight: MIN_TARGET + 8,
      flexDirection: "row",
      alignItems: "center",
      gap: space.xs,
      borderRadius: radius.sm,
      borderWidth: 1,
      borderColor: colors.hairline,
      backgroundColor: colors.field,
      paddingHorizontal: space.md,
    },
    invalid: { borderColor: colors.danger },
    input: {
      flex: 1,
      alignSelf: "stretch",
      paddingVertical: space.sm,
      fontFamily: fonts.body,
      fontSize: 17,
      color: colors.espresso,
    },
  }),
);
