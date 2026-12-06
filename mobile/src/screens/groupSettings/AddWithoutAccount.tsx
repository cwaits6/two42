import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useRef, useState } from "react";

import { useMember } from "@/member/MemberContext";
import { backend } from "@/services";
import {
  EMPTY_WITHOUT_ACCOUNT_DRAFT,
  validateWithoutAccountDraft,
  withoutFieldError,
  type WithoutAccountDraft,
  type WithoutAccountErrors,
} from "@/shared/memberWithoutAccount";
import { colors } from "@/theme/tokens";
import { Screen } from "@/ui/Screen";
import { Empty } from "@/ui/States";
import { Text } from "@/ui/Text";

import { managedGroup } from "./MemberMenu";
import { memberAdded, rosterChanged } from "./peopleChanges";
import { WithoutAccountFields } from "./WithoutAccountFields";

/** What the page beneath says once the member is added: a refused contact detail comes after the name. */
export function addedMessage(draft: WithoutAccountDraft, errors: WithoutAccountErrors | null): string {
  const name = `${draft.firstName.trim()} ${draft.lastName.trim()}`;
  const refused = errors ? Object.values(errors)[0] : undefined;
  return refused ? `Added ${name}. ${refused}` : `Added ${name}.`;
}

/** Add member without an account: a name, and an email and phone when the leader has them. */
export function AddWithoutAccount() {
  const { group: groupId } = useLocalSearchParams<{ group?: string }>();
  const { groups } = useMember();
  const group = managedGroup(groups, groupId);
  const router = useRouter();
  const [draft, setDraft] = useState<WithoutAccountDraft>(EMPTY_WITHOUT_ACCOUNT_DRAFT);
  const [errors, setErrors] = useState<WithoutAccountErrors>({});
  const [busy, setBusy] = useState(false);
  const adding = useRef(false);

  async function add() {
    if (!group || adding.current) return;
    const found = validateWithoutAccountDraft(draft);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    adding.current = true;
    setBusy(true);
    const result = await backend
      .addMemberWithoutAccount(group.groupId, draft)
      .catch(() => ({ added: false, errors: { firstName: "Could not add this member." } }));
    adding.current = false;
    setBusy(false);
    if (!result.added) {
      setErrors(result.errors ?? {});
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
          Add
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Screen>
        {group ? (
          <>
            <Text variant="callout" color={colors.muted}>
              {`For someone in ${group.name} who does not use two42. They cannot sign in. You can put them on teams and serving dates.`}
            </Text>
            <WithoutAccountFields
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
