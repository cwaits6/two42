import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, StyleSheet, View } from "react-native";

import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Button } from "@/ui/Button";
import { Text } from "@/ui/Text";

import { BACKUP_COPY as COPY } from "./copy";
import { copyKey, shareKey } from "./keepKey";
import { KeyGroups } from "./KeyGroups";
import { Failure, Page } from "./Page";

const COPIED_MS = 2000;

/**
 * The Messages key, to copy, share or write down. `notices` say why it opened by itself, or that the
 * backup isn't stored yet. `onKept` runs after each copy or share that worked, `onDone` leaves.
 */
export function KeyPage({
  messagesKey,
  notices = [],
  onKept,
  onDone,
}: {
  messagesKey: string;
  notices?: string[];
  onKept: () => void;
  onDone: () => void;
}) {
  const colors = useColors();
  const [copy, setCopy] = useState<"ready" | "copied" | "again">("ready");
  const [shared, setShared] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const running = useRef(false);

  useEffect(() => {
    if (copy !== "copied") return;
    const timer = setTimeout(() => setCopy("again"), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copy]);

  async function once(step: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    // Taken down first, so a second failure shows and is announced again.
    setFailure(null);
    await step();
    running.current = false;
  }

  const onCopy = () =>
    once(async () => {
      const done = await copyKey(messagesKey);
      if (done) {
        setCopy("copied");
        onKept();
      } else setFailure(COPY.notCopied);
      AccessibilityInfo.announceForAccessibility(done ? COPY.copied : COPY.notCopied);
    });
  const onShare = () =>
    once(async () => {
      const outcome = await shareKey(messagesKey);
      if (outcome === "shared") {
        setShared(true);
        onKept();
      }
      if (outcome === "failed") setFailure(COPY.notShared);
    });

  const kept = copy !== "ready" || shared;
  return (
    <Page key="key" testID="backup-key" title={COPY.keyTitle} body={COPY.keyBody} focus>
      {notices.map((notice) => (
        <Text key={notice} variant="callout">
          {notice}
        </Text>
      ))}
      <KeyGroups messagesKey={messagesKey} />
      <Failure message={failure} />
      <View style={styles.actions} testID="backup-key-buttons">
        {/* Once the key is kept the two trade looks, not places, so a double tap on Copy can't land on Done. */}
        <Button
          kind={kept ? "secondary" : "primary"}
          label={copy === "ready" ? COPY.copy : copy === "copied" ? COPY.copied : COPY.copyAgain}
          disabled={copy === "copied"}
          onPress={onCopy}
          testID="backup-copy"
        />
        <Button kind={kept ? "primary" : "secondary"} label={COPY.done} onPress={onDone} testID="backup-done" />
        <View style={styles.withNote}>
          <Button kind="secondary" label={COPY.share} onPress={onShare} testID="backup-share" />
          <Text variant="caption" color={colors.subtle} testID="backup-warning">
            {COPY.shareWarning}
          </Text>
        </View>
      </View>
    </Page>
  );
}

const styles = StyleSheet.create({
  actions: { gap: space.md },
  withNote: { gap: space.sm },
});
