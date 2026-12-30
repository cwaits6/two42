import { Stack, usePreventRemove, useRouter } from "expo-router";
import { Fragment, useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import { managesMembers } from "@/data/peopleBackend";
import type { ServingWriteResult, TeamRosterPerson } from "@/data/servingBackend";
import { useGroup } from "@/member/GroupContext";
import { rosterChanged } from "@/screens/groupSettings/peopleChanges";
import type { WithoutAccountFieldsHandle } from "@/screens/groupSettings/WithoutAccountFields";
import { backend } from "@/services";
import { samePeople, type AssignableMember } from "@/shared/assignable";
import {
  EMPTY_WITHOUT_ACCOUNT_DRAFT,
  validateWithoutAccountDraft,
  withoutFieldError,
  type WithoutAccountDraft,
  type WithoutAccountErrors,
} from "@/shared/memberWithoutAccount";
import { formatMonthDay, formatServingDate } from "@/shared/servingDates";
import { personInitials } from "@/shared/servingDisplay";
import { useBackWhileOpen } from "@/shared/useBackWhileOpen";
import { useLoad } from "@/shared/useLoad";
import { colors, space } from "@/theme/tokens";
import { Avatar } from "@/ui/Avatar";
import { Button } from "@/ui/Button";
import { Icon } from "@/ui/Icon";
import { Row, RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";
import { Segmented } from "@/ui/Segmented";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

import {
  addSomeoneNew,
  assign,
  assignablePeople,
  choosing,
  chosenIds,
  joinThenAssign,
  matchingPeople,
  servingLine,
  startingChoice,
  type Choice,
  type Who,
} from "./assignDate";
import { AssignNew } from "./AssignNew";
import { assignRequest, sheetOutcome, type AssignRequest } from "./sheet";

const ROUTE = "/g/[groupId]/group/serving/assign";
/** A list longer than this gets a search bar. */
const SEARCH_FROM = 8;

/** Who's serving?: puts someone on a team's date, or changes who is on one a leader filled. */
export function AssignSheet() {
  const router = useRouter();
  // Taken once: a second date replaces the request before its own sheet opens.
  const [request] = useState(() => assignRequest.get());
  // A later link straight to this screen must not reopen this date; a newer request stays.
  useEffect(
    () => () => {
      if (assignRequest.get() === request) assignRequest.set(null);
    },
    [request],
  );
  if (request) return <AssignForm request={request} />;
  return (
    <>
      <Stack.Screen options={{ title: "Who's serving?" }} />
      <Screen>
        <Text variant="body" color={colors.muted}>
          Choose a date on the team’s page to put someone on it.
        </Text>
        <Button kind="secondary" label="Close" onPress={() => router.back()} />
      </Screen>
    </>
  );
}

function AssignForm({ request }: { request: AssignRequest }) {
  const { teamId, teamName, date, today, currentIds } = request;
  const { viewer, group } = useGroup();
  const router = useRouter();
  const back = useBackWhileOpen();
  const { state, reload, refresh } = useLoad(
    () => backend.servingTeamRoster(viewer, group, teamId),
    [group.groupId, teamId],
    ROUTE,
  );
  // Null until someone is chosen, so the list opens on whoever is on the date.
  const [chosen, setChosen] = useState<Choice | null>(null);
  const [showOthers, setShowOthers] = useState(false);
  const [query, setQuery] = useState("");
  const [failure, setFailure] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState<WithoutAccountDraft>(EMPTY_WITHOUT_ACCOUNT_DRAFT);
  const [errors, setErrors] = useState<WithoutAccountErrors>({});
  const [invite, setInvite] = useState(true);
  const [busy, setBusy] = useState(false);
  // Saved and leaving: the sheet can still be on screen if another page opened over it meanwhile.
  const [done, setDone] = useState(false);
  const saving = useRef(false);
  const fields = useRef<WithoutAccountFieldsHandle>(null);

  // Back, the gesture and Android's button leave Add someone new for the list, and wait for a save.
  const allowClose = usePreventRemove((busy || adding) && !done, () => {
    if (!saving.current) setAdding(false);
  });

  const read = state.status === "ready" ? state.data : null;
  const { members, others } = read ? assignablePeople(read) : { members: [], others: [] };
  const choice = chosen ?? startingChoice(members, currentIds);
  const other = others.find((p) => p.id === choice.picked);
  // Nobody is chosen once a fresh read no longer lists them.
  const ids = other || members.some((m) => m.id === choice.picked) ? chosenIds(members, choice) : [];
  const canAddNew = managesMembers(group) || viewer.role === "admin";
  const searching = query.trim() !== "";
  const shown = matchingPeople(members, query);
  // Someone chosen who has since left the team is listed here, so Save never acts on a hidden choice.
  const listOthers = showOthers || (!!chosen && !!other);
  const shownOthers = listOthers || searching ? matchingPeople(others, query) : [];
  const day = formatMonthDay(date, today);
  const searchLabel = others.length > 0 ? "Search people" : "Search team members";
  const canSave = !!read && !busy && !done && (adding || (ids.length > 0 && !samePeople(ids, currentIds)));

  function pick(id: string) {
    setFailure(null);
    // Keeps a chosen person from the group in view once the search is cleared.
    if (others.some((p) => p.id === id)) setShowOthers(true);
    setChosen(choosing(members, id));
  }

  function openAddNew() {
    // The list's search bar comes back empty.
    setQuery("");
    setFailure(null);
    setAdding(true);
  }

  function start(): boolean {
    if (saving.current) return false;
    saving.current = true;
    setBusy(true);
    setFailure(null);
    return true;
  }

  function stop() {
    saving.current = false;
    setBusy(false);
  }

  function finish(result: ServingWriteResult) {
    setBusy(false);
    setDone(true);
    allowClose();
    sheetOutcome.set({ teamId, result });
    back();
  }

  async function save() {
    if (!canSave || !start()) return;
    const result = other
      ? await joinThenAssign(backend, request, other)
      : { ...(await assign(backend, request, ids)), joined: false };
    if (result.ok) {
      finish({ ok: true, message: servingLine(other ? [other] : members, ids, day) });
      return;
    }
    // On the team but not the date: the list here is out of date, so the team's page says it.
    if (result.joined) {
      finish({ ok: false, message: result.message });
      return;
    }
    setFailure(result.message);
    stop();
    // Someone else may have taken the date, or changed who is on the team, since either was read.
    refresh();
    sheetOutcome.set({ teamId, result: { ok: false, message: "" } });
  }

  async function saveNew() {
    if (saving.current || done) return;
    const found = validateWithoutAccountDraft(draft);
    setErrors(found);
    if (Object.keys(found).length > 0) {
      fields.current?.focusFirstError(found);
      return;
    }
    if (!start()) return;
    const target = { ...request, groupId: group.groupId, groupName: group.name, day };
    const outcome = await addSomeoneNew(backend, target, draft, invite);
    if (!outcome.added) {
      setErrors(outcome.errors);
      stop();
      fields.current?.focusFirstError(outcome.errors);
      return;
    }
    rosterChanged();
    finish(outcome.result);
  }

  function personRow(m: AssignableMember) {
    const picked = m.id === choice.picked;
    const person: TeamRosterPerson | undefined = [...(read?.members ?? []), ...(read?.candidates ?? [])].find((p) => p.id === m.id);
    return (
      <Fragment key={m.id}>
        <Row
          label={m.name}
          detail={m.hasLogin ? null : "No account"}
          leading={person ? <Avatar initials={personInitials(person)} size={40} photo={person.avatar_url} /> : undefined}
          trailing={
            <Icon name={picked ? "checkCircleFilled" : "circle"} size={24} tintColor={picked ? colors.clayText : colors.muted} />
          }
          selected={picked}
          disabled={busy}
          onPress={() => pick(m.id)}
          testID={`assign-${m.id}`}
        />
        {picked && m.spouse ? (
          <View style={styles.under}>
            <Text variant="bodyStrong">Both or one of them?</Text>
            <Segmented<Who>
              options={[
                { value: "both", label: m.spouse.coupleName },
                { value: "one", label: `Just ${m.firstName}` },
                { value: "spouse", label: `Just ${m.spouse.firstName}` },
              ]}
              value={choice.who}
              onChange={(who) => setChosen({ picked: m.id, who })}
              disabled={busy}
            />
          </View>
        ) : null}
        {picked && m.id === other?.id ? (
          <View style={styles.under}>
            <Text variant="callout" color={colors.muted}>
              {`We add them to ${teamName} and put them on this date.`}
            </Text>
          </View>
        ) : null}
      </Fragment>
    );
  }

  return (
    <>
      <Stack.Screen options={{ title: formatServingDate(date, today), gestureEnabled: !busy }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button disabled={busy} onPress={() => (adding && !done ? setAdding(false) : router.back())}>
          {adding && !done ? "Back" : "Cancel"}
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button variant="done" disabled={!canSave} onPress={() => void (adding ? saveNew() : save())}>
          {busy ? "Saving…" : "Save"}
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      {!adding && members.length + others.length > SEARCH_FROM ? (
        <Stack.SearchBar
          placeholder={searchLabel}
          hideWhenScrolling={false}
          onChangeText={(event) => setQuery(event.nativeEvent.text)}
          onCancelButtonPress={() => setQuery("")}
        />
      ) : null}
      <Screen>
        {adding ? (
          <AssignNew
            teamName={teamName}
            groupName={group.name}
            people={[...members, ...others]}
            draft={draft}
            errors={errors}
            invite={invite}
            busy={busy}
            fields={fields}
            onChange={(next, field) => {
              setDraft(next);
              setErrors((held) => withoutFieldError(held, field));
            }}
            onInvite={setInvite}
            onUse={(person) => {
              pick(person.id);
              setAdding(false);
            }}
          />
        ) : (
          <>
            <Text variant="callout" color={colors.muted}>
              {`Choose someone on ${teamName}. We email them about the date. Choosing yourself sends no email.`}
            </Text>
            {failure ? (
              <Text variant="callout" color={colors.danger} accessibilityRole="alert" accessibilityLiveRegion="polite" testID="assign-failure">
                {failure}
              </Text>
            ) : null}
            {state.status === "loading" ? <Loading label="Loading people" /> : null}
            {state.status === "failed" ? <Failed what="the team roster" reference={state.reference} onRetry={reload} /> : null}
            {read && canAddNew ? (
              <Button kind="secondary" label="Add someone new" disabled={busy} onPress={openAddNew} testID="assign-add-new" />
            ) : null}
            {read && members.length === 0 ? (
              <Empty
                message={
                  canAddNew
                    ? "No one is on this team yet. Add someone new, or add people under Team members first."
                    : "No one is on this team yet. Add people under Team members first."
                }
              />
            ) : null}
            {searching && shown.length === 0 && shownOthers.length === 0 ? <Empty message="No one matches your search." /> : null}
            {shown.length > 0 ? (
              <View style={styles.list}>
                <Text variant="heading">Who’s serving?</Text>
                <RowGroup>{shown.map(personRow)}</RowGroup>
              </View>
            ) : null}
            {shownOthers.length > 0 ? (
              <View style={styles.list}>
                <Text variant="bodyStrong" color={colors.muted}>{`Not on ${teamName} yet`}</Text>
                <RowGroup>{shownOthers.map(personRow)}</RowGroup>
              </View>
            ) : null}
            {others.length > 0 && !listOthers && !searching ? (
              <Button
                kind="secondary"
                label={`Choose from ${group.name}`}
                disabled={busy}
                onPress={() => setShowOthers(true)}
                testID="assign-choose-group"
              />
            ) : null}
          </>
        )}
      </Screen>
    </>
  );
}

const styles = StyleSheet.create({
  list: { gap: space.sm },
  under: {
    gap: space.sm,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.hairline,
  },
});
