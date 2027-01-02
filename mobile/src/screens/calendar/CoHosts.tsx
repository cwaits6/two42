import { useEffect, useState, type ReactNode } from "react";
import { AccessibilityInfo, Pressable, StyleSheet } from "react-native";

import type { WriteResult } from "@/data/backend";
import type { Viewer } from "@/data/types";
import { backend } from "@/services";
import {
  ADD_CO_HOST,
  addLabel,
  CO_HOSTS_HELP,
  CO_HOSTS_LABEL,
  coHostChoices,
  foundMembers,
  moreMembers,
  removeLabel,
  SEARCH_MEMBERS,
  type CoHost,
  type EventHosts,
  type HostPerson,
} from "@/shared/coHosts";
import { displayName, initials } from "@/shared/names";
import { useLoad } from "@/shared/useLoad";
import { useColors } from "@/theme/useColors";
import { Avatar } from "@/ui/Avatar";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Field } from "@/ui/Field";
import { Icon } from "@/ui/Icon";
import { useReadOutOnAndroid } from "@/ui/readOut";
import { Row, RowGroup } from "@/ui/Row";
import { Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

import { publishEventChange } from "./eventChanges";

const ROUTE = "/g/[groupId]/calendar/[id]/edit";
/** Taller than MIN_TARGET, as every control on this form is. */
const REMOVE_TARGET = 48;

/** The add mode: a search over the group's other members, each row adding that person at once. */
function AddCoHost({
  viewer,
  groupId,
  hosts,
  busy,
  onAdd,
}: {
  viewer: Viewer;
  groupId: string;
  hosts: EventHosts;
  busy: boolean;
  onAdd: (person: HostPerson) => Promise<boolean>;
}) {
  const colors = useColors();
  const { state, reload } = useLoad(() => backend.coHostCandidates(viewer, groupId), [groupId], ROUTE);
  const [query, setQuery] = useState("");
  const taken = [...(hosts.maker ? [hosts.maker] : []), ...hosts.coHosts].map((h) => h.id);
  const choices = state.status === "ready" ? coHostChoices(state.data, taken, query) : null;
  const outcome = choices?.empty ?? (choices?.found ? foundMembers(choices.found) : null);

  useEffect(() => {
    if (outcome) AccessibilityInfo.announceForAccessibility(outcome);
  }, [outcome]);

  return (
    <>
      <Field
        label={SEARCH_MEMBERS}
        value={query}
        onChangeText={setQuery}
        autoCorrect={false}
        autoComplete="off"
        returnKeyType="search"
        testID="co-host-search"
      />
      {state.status === "loading" ? <Loading rows={1} label="Loading members" /> : null}
      {state.status === "failed" ? <Failed what="members" reference={state.reference} onRetry={reload} /> : null}
      {outcome ? (
        <Text variant="callout" color={colors.muted}>
          {outcome}
        </Text>
      ) : null}
      {choices && choices.rows.length > 0 ? (
        <RowGroup>
          {choices.rows.map((person) => (
            <Row
              key={person.id}
              label={displayName(person)}
              accessibilityLabel={addLabel(person)}
              leading={<Avatar initials={initials(person)} size={40} photo={person.avatar_url} />}
              trailing={<Icon name="circle" size={24} tintColor={colors.muted} />}
              disabled={busy}
              onPress={() => {
                void onAdd(person).then((added) => {
                  if (added) setQuery("");
                });
              }}
            />
          ))}
        </RowGroup>
      ) : null}
      {choices && choices.more > 0 ? (
        <Text variant="callout" color={colors.muted}>
          {moreMembers(choices.more)}
        </Text>
      ) : null}
    </>
  );
}

/** The co-hosts and, for someone who may change them, the search that adds one. What an add or a remove does is the caller's. */
function CoHostList({
  viewer,
  groupId,
  hosts,
  canChange,
  busy,
  onAdd,
  onRemove,
}: {
  viewer: Viewer;
  groupId: string;
  hosts: EventHosts;
  canChange: boolean;
  busy: boolean;
  /** Resolves false when the person wasn't added. */
  onAdd: (person: HostPerson) => Promise<boolean>;
  onRemove: (id: string) => void;
}) {
  const colors = useColors();
  const [adding, setAdding] = useState(false);
  return (
    <>
      {hosts.coHosts.length > 0 ? (
        <RowGroup>
          {hosts.coHosts.map(({ id, person }) => (
            <Row
              key={id}
              label={displayName(person)}
              leading={<Avatar initials={initials(person)} size={40} photo={person?.avatar_url} />}
              trailing={
                canChange ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={removeLabel(person)}
                    accessibilityState={{ disabled: busy }}
                    disabled={busy}
                    onPress={() => onRemove(id)}
                    style={({ pressed }) => [styles.remove, pressed && styles.pressed]}
                  >
                    <Icon name="close" size={16} tintColor={colors.muted} />
                  </Pressable>
                ) : undefined
              }
            />
          ))}
        </RowGroup>
      ) : null}
      {canChange ? (
        <Button
          kind="secondary"
          label={ADD_CO_HOST}
          accessibilityState={{ expanded: adding }}
          onPress={() => setAdding(!adding)}
          testID="add-co-host"
        />
      ) : null}
      {canChange && adding ? <AddCoHost viewer={viewer} groupId={groupId} hosts={hosts} busy={busy} onAdd={onAdd} /> : null}
    </>
  );
}

function CoHostsCard({ children }: { children: ReactNode }) {
  const colors = useColors();
  return (
    <Card testID="co-hosts">
      <Text variant="heading">{CO_HOSTS_LABEL}</Text>
      <Text variant="callout" color={colors.muted}>
        {CO_HOSTS_HELP}
      </Text>
      {children}
    </Card>
  );
}

/** The co-hosts of an event still to be added, which save with the form. The viewer will be the one who made it. */
export function HeldCoHosts({
  viewer,
  groupId,
  coHosts,
  onChange,
  disabled,
}: {
  viewer: Viewer;
  groupId: string;
  coHosts: CoHost[];
  onChange: (coHosts: CoHost[]) => void;
  disabled: boolean;
}) {
  return (
    <CoHostsCard>
      <CoHostList
        viewer={viewer}
        groupId={groupId}
        hosts={{ maker: { id: viewer.userId, person: null }, makerShown: true, coHosts }}
        canChange
        busy={disabled}
        onAdd={async (person) => {
          onChange([...coHosts.filter((h) => h.id !== person.id), { id: person.id, person }]);
          return true;
        }}
        onRemove={(id) => onChange(coHosts.filter((h) => h.id !== id))}
      />
    </CoHostsCard>
  );
}

/**
 * The event's co-hosts, for a one-off or a whole series. Adds and removes save at once, apart from
 * the form's Save. Without `canChange` it is a list to read.
 */
export function CoHosts({
  viewer,
  groupId,
  eventId,
  canChange,
  disabled,
  onBusyChange,
  onWritten,
}: {
  viewer: Viewer;
  groupId: string;
  eventId: string;
  canChange: boolean;
  disabled: boolean;
  /** A refusal shows here, so the form stays open while a write is pending. */
  onBusyChange: (busy: boolean) => void;
  /** Called after an add or a remove was sent, landed or not, and before the form is free again. */
  onWritten?: () => Promise<void>;
}) {
  const colors = useColors();
  const { state, reload, refresh, updateData } = useLoad(() => backend.eventHosts(viewer, groupId, eventId), [groupId, eventId], ROUTE);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  useReadOutOnAndroid(failure);

  async function write(save: () => Promise<WriteResult>, change: (held: CoHost[]) => CoHost[]): Promise<boolean> {
    if (busy || disabled) return false;
    setBusy(true);
    onBusyChange(true);
    setFailure(null);
    const result = await save();
    await onWritten?.();
    setBusy(false);
    onBusyChange(false);
    if (!result.ok) {
      setFailure(result.message);
      return false;
    }
    updateData((held) => ({ ...held, coHosts: change(held.coHosts) }));
    publishEventChange("saved");
    return true;
  }

  async function remove(id: string) {
    const removed = await write(
      () => backend.removeCoHost(viewer, groupId, eventId, id),
      (held) => held.filter((h) => h.id !== id),
    );
    // The remove may have landed and only its answer been lost.
    if (!removed) {
      refresh();
      publishEventChange("saved");
    }
  }

  return (
    <CoHostsCard>
      {state.status === "loading" ? <Loading rows={1} label="Loading the co-hosts" /> : null}
      {state.status === "failed" ? <Failed what="the co-hosts" reference={state.reference} onRetry={reload} /> : null}
      {failure ? (
        <Text variant="callout" color={colors.danger} accessibilityRole="alert">
          {failure}
        </Text>
      ) : null}
      {state.status === "ready" ? (
        <CoHostList
          viewer={viewer}
          groupId={groupId}
          hosts={state.data}
          canChange={canChange}
          busy={busy || disabled}
          onAdd={(person) =>
            write(
              () => backend.addCoHost(viewer, groupId, eventId, person.id),
              (held) => [...held.filter((h) => h.id !== person.id), { id: person.id, person }],
            )
          }
          onRemove={(id) => void remove(id)}
        />
      ) : null}
    </CoHostsCard>
  );
}

const styles = StyleSheet.create({
  // Pulled into the row's own padding, so the target is full size without a taller row.
  remove: { width: REMOVE_TARGET, height: REMOVE_TARGET, marginVertical: -8, marginRight: -12, alignItems: "center", justifyContent: "center" },
  pressed: { opacity: 0.6 },
});
