import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useRef, useState } from "react";

import type { WithoutAccountAdded } from "@/data/peopleBackend";
import { useMember } from "@/member/MemberContext";
import { backend } from "@/services";
import {
  EMPTY_WITHOUT_ACCOUNT_DRAFT,
  validateWithoutAccountDraft,
  withoutFieldError,
  type WithoutAccountDraft,
  type WithoutAccountErrors,
} from "@/shared/memberWithoutAccount";
import { useColors } from "@/theme/useColors";
import { FormTitle } from "@/ui/FormTitle";
import { Screen } from "@/ui/Screen";
import { Empty } from "@/ui/States";
import { Text } from "@/ui/Text";
import { stay, useFormBack } from "@/ui/useFormBack";

import { managedGroup } from "./MemberMenu";
import { memberAdded, rosterChanged } from "./peopleChanges";
import { addedMessage, unconfirmedMessage } from "./withoutAccountMessages";
import { WithoutAccountFields, type WithoutAccountFieldsHandle } from "./WithoutAccountFields";

/** Add member without an account: a name, and an email and phone when the leader has them. */
export function AddWithoutAccount() {
  const colors = useColors();
  const { group: groupId } = useLocalSearchParams<{ group?: string }>();
  const { groups } = useMember();
  const group = managedGroup(groups, groupId);
  const router = useRouter();
  const [draft, setDraft] = useState<WithoutAccountDraft>(EMPTY_WITHOUT_ACCOUNT_DRAFT);
  const [errors, setErrors] = useState<WithoutAccountErrors>({});
  const [busy, setBusy] = useState(false);
  const adding = useRef(false);
  const fields = useRef<WithoutAccountFieldsHandle>(null);
  useFormBack(busy ? stay : null);

  async function add() {
    if (!group || adding.current) return;
    const found = validateWithoutAccountDraft(draft);
    setErrors(found);
    if (Object.keys(found).length > 0) {
      fields.current?.focusFirstError(found);
      return;
    }
    adding.current = true;
    setBusy(true);
    const result: WithoutAccountAdded = await backend
      .addMemberWithoutAccount(group.groupId, draft)
      .catch(() => ({ added: false, unknown: true, errors: null }));
    adding.current = false;
    setBusy(false);
    if (result.unknown) {
      memberAdded.leave(unconfirmedMessage(draft));
      rosterChanged();
      router.back();
      return;
    }
    if (!result.added) {
      setErrors(result.errors ?? {});
      if (result.errors) fields.current?.focusFirstError(result.errors);
      return;
    }
    memberAdded.leave(addedMessage(draft, result.errors));
    rosterChanged();
    router.back();
  }

  return (
    <>
      <Stack.Screen options={{ title: "Add member without an account", gestureEnabled: !busy }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button disabled={busy} onPress={() => router.back()}>
          Cancel
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button variant="done" hidden={!group} disabled={busy} onPress={() => void add()}>
          {busy ? "Adding…" : "Add"}
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Screen>
        <FormTitle title="Add member without an account" />
        {group ? (
          <>
            <Text variant="callout" color={colors.muted}>
              {`For someone in ${group.name} who does not use two42. They cannot sign in. You can put them on teams and serving dates.`}
            </Text>
            <WithoutAccountFields
              ref={fields}
              draft={draft}
              errors={errors}
              disabled={busy}
              onChange={(next, field) => {
                setDraft(next);
                setErrors((held) => withoutFieldError(held, field));
              }}
            />
          </>
        ) : (
          <Empty message="You can't add members to this group." />
        )}
      </Screen>
    </>
  );
}
