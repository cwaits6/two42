import { Stack, useRouter, type Href } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Alert } from "react-native";

import { useGroup } from "@/member/GroupContext";
import { backend } from "@/services";
import { useLoad } from "@/shared/useLoad";
import { colors } from "@/theme/tokens";
import { Avatar } from "@/ui/Avatar";
import { Field } from "@/ui/Field";
import { Icon } from "@/ui/Icon";
import { Row, RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

import { markMessagesChanged, useMessagesOpened, useMessagesReady } from "./messagesState";
import { nameInitials } from "./people";

const NAME_MAX = 60;
const START_FAILED = "Couldn’t start it. Check your connection and try again.";

/** New message: one person for a direct message, or several people and a name for a chat. */
export function NewMessage() {
  const { viewer, group } = useGroup();
  const router = useRouter();
  const ready = useMessagesReady(viewer, useMessagesOpened(viewer), viewer.userId);
  const { state, reload } = useLoad(
    () => (ready ? backend.messageablePeople(viewer) : Promise.resolve(null)),
    [viewer.userId, ready],
    "/g/[groupId]/messages/new",
  );
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<string[]>([]);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  // Cancel works while Start is pending; a late answer must not move a screen the member already left.
  const left = useRef(false);
  useEffect(() => {
    left.current = false;
    return () => {
      left.current = true;
    };
  }, []);

  const people = state.status === "ready" ? state.data : null;
  const wanted = query.trim().toLowerCase();
  const shown = (people ?? []).filter((person) => !wanted || person.name.toLowerCase().includes(wanted));
  const chat = chosen.length > 1;
  const canStart = chosen.length > 0 && (!chat || name.trim().length > 0) && !busy;

  function toggle(id: string) {
    setChosen((held) => (held.includes(id) ? held.filter((other) => other !== id) : [...held, id]));
  }

  async function start() {
    if (!canStart) return;
    setBusy(true);
    const result = await (chat ? backend.startChat(viewer, chosen, name.trim()) : backend.startDirect(viewer, chosen[0])).catch(
      () => ({ ok: false as const, message: START_FAILED }),
    );
    if (result.ok) markMessagesChanged();
    if (left.current) return;
    setBusy(false);
    if (!result.ok) {
      Alert.alert(chat ? "Chat not started" : "Message not started", result.message);
      return;
    }
    router.back();
    router.push(`/g/${group.groupId}/messages/${result.conversationId}` as Href);
  }

  return (
    <>
      <Stack.Screen options={{ title: "New message" }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button
          onPress={() => {
            left.current = true;
            router.back();
          }}
        >
          Cancel
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button variant="done" disabled={!canStart} onPress={() => void start()}>
          Start
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Stack.SearchBar
        placeholder="Search people"
        hideWhenScrolling={false}
        onChangeText={(event) => setQuery(event.nativeEvent.text)}
        onCancelButtonPress={() => setQuery("")}
      />
      <Screen>
        {chat ? (
          <Field
            label="Chat name"
            value={name}
            onChangeText={setName}
            maxLength={NAME_MAX}
            editable={!busy}
            hint="Everyone in the chat sees this name."
            testID="new-message-name"
          />
        ) : null}
        <Text variant="callout" color={colors.muted}>
          Choose one person for a direct message, or several for a chat.
        </Text>
        {state.status === "loading" || !ready ? <Loading label="Loading people" /> : null}
        {state.status === "failed" ? <Failed what="people" reference={state.reference} onRetry={reload} /> : null}
        {people && shown.length === 0 ? (
          <Empty message={wanted ? "No one matches your search." : "No one in your groups can be messaged yet."} />
        ) : null}
        {shown.length > 0 ? (
          <RowGroup>
            {shown.map((person) => {
              const selected = chosen.includes(person.id);
              return (
                <Row
                  key={person.id}
                  label={person.name}
                  leading={<Avatar initials={nameInitials(person.name)} size={40} photo={person.photo} />}
                  trailing={
                    <Icon
                      name={selected ? "checkCircleFilled" : "circle"}
                      size={24}
                      tintColor={selected ? colors.clayText : colors.muted}
                    />
                  }
                  selected={selected}
                  disabled={busy}
                  onPress={() => toggle(person.id)}
                  testID={`new-message-person-${person.id}`}
                />
              );
            })}
          </RowGroup>
        ) : null}
        {/* The header button can be out of reach of a simulator flow, so the same action ends the list. */}
        <Row label={chat ? "Start chat" : "Start message"} disabled={!canStart} onPress={() => void start()} testID="new-message-start" />
      </Screen>
    </>
  );
}
