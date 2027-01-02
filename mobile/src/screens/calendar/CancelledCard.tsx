import type { ReactNode } from "react";

import type { CancelAction } from "@/data/cancelledEvents";
import {
  DATE_CANCELLED_LINE,
  EVENT_CANCELLED_LINE,
  REMOVE_LABEL,
  REMOVED_LINE,
  restoreLabel,
  type CancelTarget,
} from "@/shared/cancelled";
import { useColors } from "@/theme/useColors";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Text } from "@/ui/Text";

/** Stands where the reader's answer was: that it is cancelled, and what they can do about it. */
export function CancelledCard({
  target,
  canRestore,
  removed,
  running,
  onAsk,
  children,
}: {
  target: CancelTarget;
  canRestore: boolean;
  removed: boolean;
  running: { action: CancelAction; line: string } | null;
  onAsk: (action: CancelAction) => void;
  children?: ReactNode;
}) {
  const colors = useColors();
  const label = (action: CancelAction, text: string) => (running?.action === action ? running.line : text);
  return (
    <Card>
      <Text variant="heading" testID="event-cancelled-line">
        {target === "date" ? DATE_CANCELLED_LINE : EVENT_CANCELLED_LINE}
      </Text>
      {canRestore ? (
        <Button
          label={label("restore", restoreLabel(target))}
          busy={running?.action === "restore"}
          disabled={!!running}
          onPress={() => onAsk("restore")}
          testID="event-restore"
        />
      ) : null}
      {removed ? (
        <Text variant="body" color={colors.muted}>
          {REMOVED_LINE}
        </Text>
      ) : (
        <Button
          kind="secondary"
          label={label("remove", REMOVE_LABEL)}
          busy={running?.action === "remove"}
          disabled={!!running}
          onPress={() => onAsk("remove")}
          testID="event-remove"
        />
      )}
      {children}
    </Card>
  );
}
