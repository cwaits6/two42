import { Redirect, Stack, useRouter, type Href } from "expo-router";
import { useRef, useState } from "react";

import { managesMembers } from "@/data/peopleBackend";
import { useGroup } from "@/member/GroupContext";
import { backend } from "@/services";
import {
  ASK_FIRST_HELP,
  ASK_FIRST_LABEL,
  DEFAULT_EXPIRY_PRESET,
  DEFAULT_USE_PRESET,
  EXPIRY_PRESETS,
  USE_PRESETS,
  type ExpiryPreset,
  type UsePreset,
} from "@/shared/invites";
import { useColors } from "@/theme/useColors";
import { FormTitle } from "@/ui/FormTitle";
import { useReadOutOnAndroid } from "@/ui/readOut";
import { Screen } from "@/ui/Screen";
import { SwitchRow } from "@/ui/SwitchRow";
import { Text } from "@/ui/Text";
import { stay, useFormBack } from "@/ui/useFormBack";

import { ChoiceRows } from "./ChoiceRows";
import { inviteAdded } from "./peopleChanges";

/** Add invite link: how long it lasts and how many people may use it. */
export function AddInviteLink() {
  const colors = useColors();
  const { viewer, group } = useGroup();
  const router = useRouter();
  const [expiry, setExpiry] = useState<ExpiryPreset>(DEFAULT_EXPIRY_PRESET);
  const [uses, setUses] = useState<UsePreset>(DEFAULT_USE_PRESET);
  const [askFirst, setAskFirst] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const adding = useRef(false);
  useFormBack(busy ? stay : null);
  useReadOutOnAndroid(failure);

  async function add() {
    // The toolbar button stays live for a tap that lands before it shows as disabled.
    if (adding.current) return;
    adding.current = true;
    setBusy(true);
    setFailure(null);
    const result = await backend
      .addInviteLink(viewer, group.groupId, expiry, uses, askFirst)
      .catch(() => ({ ok: false as const, message: "Couldn't add the link. Try again." }));
    adding.current = false;
    setBusy(false);
    if (!result.ok) {
      setFailure(result.message);
      return;
    }
    inviteAdded.leave("Link added.");
    router.back();
  }

  if (!managesMembers(group)) return <Redirect href={`/g/${group.groupId}/group` as Href} />;
  return (
    <>
      {/* Closed mid-add, the add's own close would then dismiss the screen underneath. */}
      <Stack.Screen options={{ title: "Add invite link", gestureEnabled: !busy }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button disabled={busy} onPress={() => router.back()}>
          Cancel
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button variant="done" disabled={busy} onPress={() => void add()}>
          Add
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Screen>
        <FormTitle title="Add invite link" />
        <Text variant="callout" color={colors.muted}>
          {`Anyone with the link can join ${group.name}. You can revoke it at any time.`}
        </Text>
        {failure ? (
          <Text variant="callout" color={colors.danger} accessibilityRole="alert" testID="invite-add-failure">
            {failure}
          </Text>
        ) : null}
        <ChoiceRows title="Expires" options={EXPIRY_PRESETS} value={expiry} onChange={setExpiry} disabled={busy} testID="invite-expiry" />
        <ChoiceRows title="Uses" options={USE_PRESETS} value={uses} onChange={setUses} disabled={busy} testID="invite-uses" />
        <SwitchRow
          label={ASK_FIRST_LABEL}
          detail={ASK_FIRST_HELP}
          value={askFirst}
          onChange={setAskFirst}
          disabled={busy}
          testID="invite-ask-first"
        />
      </Screen>
    </>
  );
}
