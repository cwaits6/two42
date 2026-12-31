import { Stack, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { StyleSheet } from "react-native";

import type { FamilyWrite } from "@/data/familyBackend";
import { useViewer } from "@/member/MemberContext";
import { AdminOnly } from "@/screens/churchAdmin/AdminOnly";
import { backend } from "@/services";
import {
  ADD_FAMILY,
  adminRelationships,
  askErrorMessage,
  NO_MATCH,
  refusalMessage,
  RELATIONSHIPS,
  SAVE_FAILED,
  SEARCH_FAILED,
  SEARCH_MIN,
  SEARCHING,
  SEND_REQUEST,
  SUGGESTIONS_HEADING,
  type FamilyCandidate,
  type FamilySide,
} from "@/shared/familyLinks";
import { displayName, initials } from "@/shared/names";
import { useLoad } from "@/shared/useLoad";
import { colors, space } from "@/theme/tokens";
import { AdaptiveRow, adaptiveText } from "@/ui/AdaptiveRow";
import { Avatar } from "@/ui/Avatar";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Field } from "@/ui/Field";
import { Row, RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

import { familyChanged } from "./familyChanges";
import { SideChoice } from "./SideChoice";

const ROUTE = "/profile/add-family";
/** The search waits for typing to pause, as the web dialog does. */
const SEARCH_DELAY_MS = 300;

function People({ title, people, onChoose }: { title?: string; people: FamilyCandidate[]; onChoose: (person: FamilyCandidate) => void }) {
  return (
    <RowGroup title={title}>
      {people.map((person) => (
        <Row
          key={person.id}
          label={displayName(person)}
          leading={<Avatar initials={initials(person)} size={36} photo={person.avatar_url} />}
          onPress={() => onChoose(person)}
          testID={`family-person-${person.id}`}
        />
      ))}
    </RowGroup>
  );
}

function Form({
  relationships,
  search,
  suggest,
  submitLabel,
  pendingLabel,
  ask,
  failed,
}: {
  relationships: readonly { value: FamilySide; label: string }[];
  search: (query: string) => Promise<FamilyCandidate[]>;
  /** People to offer before anything is typed; left out where there are none. */
  suggest?: () => Promise<FamilyCandidate[]>;
  submitLabel: string;
  pendingLabel: string;
  ask: (personId: string, side: FamilySide) => Promise<FamilyWrite>;
  /** What a refused save says. */
  failed: (code: string | undefined, person: FamilyCandidate) => string;
}) {
  const router = useRouter();
  const [person, setPerson] = useState<FamilyCandidate | null>(null);
  const [side, setSide] = useState<FamilySide | null>(null);
  const [query, setQuery] = useState("");
  /** `people` is null when the search failed. */
  const [result, setResult] = useState<{ query: string; people: FamilyCandidate[] | null } | null>(null);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  // Cancel stays usable while sending, and going back again would close the screen underneath.
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);
  // Nothing shows while they load or when they fail: the member can type.
  const suggested = useLoad(async () => (suggest ? suggest() : []), [], ROUTE);

  const wanted = query.trim();
  const searching = wanted.length >= SEARCH_MIN;
  const found = searching && result?.query === wanted ? result : null;
  const suggestions = query === "" && suggested.state.status === "ready" ? suggested.state.data : [];

  useEffect(() => {
    if (!searching) return;
    let live = true;
    const timer = setTimeout(() => {
      search(wanted).then(
        (people) => live && setResult({ query: wanted, people }),
        () => live && setResult({ query: wanted, people: null }),
      );
    }, SEARCH_DELAY_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // Only what was typed starts a search; `search` is a new function on each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searching, wanted]);

  const choose = (next: FamilyCandidate | null) => {
    setPerson(next);
    setFailure(null);
  };
  const refusal = person && refusalMessage(person);

  async function submit() {
    if (!person || !side || saving) return;
    setSaving(true);
    setFailure(null);
    let saved: FamilyWrite;
    try {
      saved = await ask(person.id, side);
    } catch {
      saved = { ok: false };
    }
    setSaving(false);
    familyChanged();
    if (!open.current) return;
    if (saved.ok) router.back();
    else setFailure(failed(saved.code, person));
  }

  return (
    <>
      {person ? (
        <Card>
          <Text variant="label" color={colors.subtle}>
            Person
          </Text>
          <AdaptiveRow style={styles.chosen}>
            <Avatar initials={initials(person)} size={44} photo={person.avatar_url} />
            <Text variant="bodyStrong" style={adaptiveText}>
              {displayName(person)}
            </Text>
            <Button kind="plain" label="Change" disabled={saving} onPress={() => choose(null)} testID="family-change" />
          </AdaptiveRow>
          {refusal || failure ? (
            <Text variant="callout" color={colors.danger} accessibilityRole="alert" accessibilityLiveRegion="polite">
              {refusal ?? failure}
            </Text>
          ) : null}
        </Card>
      ) : (
        <>
          <Card>
            <Field
              label="Person"
              value={query}
              onChangeText={setQuery}
              autoCorrect={false}
              autoComplete="off"
              returnKeyType="search"
              testID="family-search"
            />
          </Card>
          {suggestions.length > 0 ? <People title={SUGGESTIONS_HEADING} people={suggestions} onChoose={choose} /> : null}
          {searching && !found ? (
            <Text variant="callout" color={colors.muted} accessibilityLiveRegion="polite">
              {SEARCHING}
            </Text>
          ) : null}
          {found?.people?.length === 0 ? (
            <Text variant="callout" color={colors.muted} accessibilityLiveRegion="polite">
              {NO_MATCH}
            </Text>
          ) : null}
          {found && !found.people ? (
            <Text variant="callout" color={colors.danger} accessibilityRole="alert" accessibilityLiveRegion="polite">
              {SEARCH_FAILED}
            </Text>
          ) : null}
          {found?.people?.length ? <People people={found.people} onChoose={choose} /> : null}
        </>
      )}
      <Card>
        <Text variant="label" color={colors.subtle}>
          Relationship
        </Text>
        <SideChoice options={relationships} value={side} onPress={setSide} disabled={saving} testID="family-side" />
      </Card>
      <Button
        label={saving ? pendingLabel : submitLabel}
        busy={saving}
        disabled={!person || !side || !!refusal}
        onPress={() => void submit()}
        testID="family-send"
      />
    </>
  );
}

/** For a member without an account, whom a church admin asks for. */
function ForMember({ memberId }: { memberId: string }) {
  const viewer = useViewer();
  const { state, reload } = useLoad(() => backend.churchMember(viewer, memberId), [viewer.userId, memberId], ROUTE);
  if (state.status === "loading") return <Loading rows={1} label="Loading this member" />;
  if (state.status === "failed") return <Failed what="this member" reference={state.reference} onRetry={reload} />;
  if (!state.data) return <Empty message="This member is no longer in your church." />;
  return (
    <Form
      relationships={adminRelationships(state.data.profile)}
      search={(query) => backend.searchMemberFamily(memberId, query)}
      submitLabel={ADD_FAMILY}
      pendingLabel="Adding…"
      ask={(personId, side) => backend.addMemberFamily(memberId, personId, side)}
      failed={() => SAVE_FAILED}
    />
  );
}

/** Add family: for the member themselves, or with `memberId` for a member without an account. */
export function AddFamily({ memberId }: { memberId?: string }) {
  const router = useRouter();
  return (
    <>
      <Stack.Screen options={{ title: ADD_FAMILY }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button onPress={() => router.back()}>Cancel</Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Screen>
        {memberId ? (
          <AdminOnly>
            <ForMember memberId={memberId} />
          </AdminOnly>
        ) : (
          <Form
            relationships={RELATIONSHIPS}
            search={(query) => backend.searchFamily(query)}
            suggest={() => backend.suggestFamily()}
            submitLabel={SEND_REQUEST}
            pendingLabel="Sending…"
            ask={(personId, side) => backend.askFamily(personId, side)}
            failed={askErrorMessage}
          />
        )}
      </Screen>
    </>
  );
}

const styles = StyleSheet.create({
  chosen: { gap: space.md },
});
