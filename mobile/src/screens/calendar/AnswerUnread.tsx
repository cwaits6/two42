import { colors } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { Failed } from "@/ui/States";
import { Text } from "@/ui/Text";

/** In place of an answer's fields when the event couldn't be read again for them. */
export function AnswerUnread({ reference, onRetry }: { reference: string | null; onRetry: () => void }) {
  if (reference !== null) return <Failed what="the event" reference={reference} onRetry={onRetry} />;
  return (
    <>
      <Text variant="callout" color={colors.muted}>
        Replies unavailable. Try again later.
      </Text>
      <Button kind="secondary" label="Try again" onPress={onRetry} />
    </>
  );
}
