import { useColors } from "@/theme/useColors";
import { Button } from "@/ui/Button";
import { Text } from "@/ui/Text";

/** Invite to two42 and Link to account for a member without an account; no `onLink` for someone who may only invite. */
export function AccountActions({
  onInvite,
  onLink,
  disabled,
  unsaved,
}: {
  onInvite: () => void;
  onLink?: () => void;
  disabled?: boolean;
  /** The page holds changes that aren't saved, which both actions wait for. */
  unsaved?: boolean;
}) {
  const colors = useColors();
  const off = disabled || unsaved;
  return (
    <>
      <Text variant="body" color={colors.muted}>
        {onLink
          ? "Invite them to set up an account, or link them to the account they already have. Either way they keep their groups, teams and serving dates."
          : "Invite them to set up an account. They keep their groups, teams and serving dates."}
      </Text>
      <Button kind="secondary" label="Invite to two42" disabled={off} onPress={onInvite} testID="member-account-invite" />
      {onLink ? <Button kind="secondary" label="Link to account" disabled={off} onPress={onLink} testID="member-account-link" /> : null}
      {unsaved ? (
        <Text variant="body" color={colors.muted}>
          Save your changes first.
        </Text>
      ) : null}
    </>
  );
}
