import { Stack } from "expo-router";
import { useEffect, useState } from "react";

import { ReadError } from "@/data/backend";
import type { FamilyMemberRelationship, MemberSearchResult } from "@/data/types";
import { logError } from "@/log";
import { useOwnProfile } from "@/screens/useOwnProfile";
import { useSideControl } from "@/screens/useSideControl";
import { useCloseForm } from "@/screens/useCloseForm";
import { useHoldForm } from "@/screens/useHoldForm";
import { backend } from "@/services";
import { displayName, initials } from "@/shared/names";
import { useColors } from "@/theme/useColors";
import { Avatar } from "@/ui/Avatar";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Field } from "@/ui/Field";
import { Row, RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";
import { Segmented } from "@/ui/Segmented";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";
import { pageTitle } from "@/ui/pageTitle";

const ROUTE = "/household/add-member";

const RELATIONSHIPS: { value: FamilyMemberRelationship; label: string }[] = [
  { value: "spouse", label: "Spouse" },
  { value: "primary", label: "Primary" },
  { value: "child", label: "Child (adult)" },
  { value: "parent", label: "Parent" },
  { value: "sibling", label: "Sibling" },
  { value: "other", label: "Other" },
];

/** The search waits for typing to pause, as the web dialog does. */
const SEARCH_DELAY_MS = 300;
const MIN_QUERY = 2;

type Outcome = { status: "failed"; reference: string } | { status: "ready"; people: MemberSearchResult[] };

function Search() {
  const colors = useColors();
  const beside = useSideControl();
  const close = useCloseForm();
  const [relationship, setRelationship] = useState<FamilyMemberRelationship>("spouse");
  const [query, setQuery] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ query: string; outcome: Outcome } | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  useHoldForm(adding !== null);
  const [failure, setFailure] = useState<string | null>(null);
  const q = query.trim();
  const outcome = q.length >= MIN_QUERY && result?.query === q ? result.outcome : null;

  useEffect(() => {
    if (q.length < MIN_QUERY) return;
    let live = true;
    const timer = setTimeout(() => {
      backend.searchMembersToAdd(q).then(
        (people) => {
          if (live) setResult({ query: q, outcome: { status: "ready", people } });
        },
        (error: unknown) => {
          if (!live) return;
          const reference =
            error instanceof ReadError ? error.reference : logError("Member search failed", error, { route: ROUTE });
          setResult({ query: q, outcome: { status: "failed", reference } });
        },
      );
    }, SEARCH_DELAY_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [q, attempt]);

  async function add(person: MemberSearchResult) {
    setAdding(person.id);
    setFailure(null);
    const added = await backend.addMemberToHousehold(person.id, relationship);
    setAdding(null);
    if (added.ok) close();
    else setFailure(added.message);
  }

  return (
    <>
      <Text variant="body">Search for someone who has an account and isn’t in a household yet.</Text>
      <Card>
        <Text variant="label" color={colors.subtle}>
          Their relationship to your household
        </Text>
        <Segmented options={RELATIONSHIPS} value={relationship} onChange={setRelationship} />
        <Field
          label="Search by name"
          value={query}
          onChangeText={setQuery}
          autoCorrect={false}
          autoComplete="off"
          returnKeyType="search"
        />
      </Card>
      {failure ? (
        <Text variant="callout" color={colors.danger} accessibilityRole="alert">
          {failure}
        </Text>
      ) : null}
      {q.length >= MIN_QUERY && !outcome ? (
        <Text variant="callout" color={colors.muted} accessibilityLiveRegion="polite">
          Searching…
        </Text>
      ) : null}
      {outcome?.status === "failed" ? (
        <Failed what="the search" reference={outcome.reference} onRetry={() => {
            setResult(null);
            setAttempt(attempt + 1);
          }} />
      ) : null}
      {outcome?.status === "ready" && outcome.people.length === 0 ? (
        <Empty message="No one without a household matches that name." />
      ) : null}
      {outcome?.status === "ready" && outcome.people.length > 0 ? (
        <RowGroup>
          {outcome.people.map((person) => (
            <Row
              key={person.id}
              label={displayName(person)}
              detail={person.email}
              leading={<Avatar initials={initials(person)} size={36} />}
              {...beside(
                <Button
                  kind="plain"
                  label={adding === person.id ? "Adding…" : "Add"}
                  accessibilityLabel={`Add ${displayName(person)}`}
                  busy={adding === person.id}
                  disabled={!!adding}
                  onPress={() => void add(person)}
                />,
              )}
            />
          ))}
        </RowGroup>
      ) : null}
    </>
  );
}

export default function AddMember() {
  const { state, reload } = useOwnProfile(ROUTE);
  const household = state.status === "ready" ? state.data?.household : null;
  return (
    <>
      <Stack.Screen options={pageTitle("Add a member")} />
      <Screen>
        {state.status === "loading" ? <Loading rows={1} label="Loading your household" /> : null}
        {state.status === "failed" ? <Failed what="your household" reference={state.reference} onRetry={reload} /> : null}
        {state.status === "ready" && !household?.canEdit ? (
          <Empty message="The household’s primary member or spouse edits these details." />
        ) : null}
        {household?.canEdit ? <Search /> : null}
      </Screen>
    </>
  );
}
