import { Stack, useRouter } from "expo-router";
import { Icon } from "@/ui/Icon";
import { useEffect, useState } from "react";

import { useStore } from "@/shared/store";
import { useColors } from "@/theme/useColors";
import { Avatar } from "@/ui/Avatar";
import { FormTitle } from "@/ui/FormTitle";
import { Row, RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";
import { useSearchColors } from "@/ui/searchColors";
import { Empty } from "@/ui/States";

import { matchingMembers, personPicker } from "./pickPersonStore";

/** Picks who receives a fund, or its second person, from the group's members, with the header's search bar. */
export function PersonPicker() {
  const colors = useColors();
  const check = <Icon name="check" size={18} tintColor={colors.clayText} />;
  const router = useRouter();
  const searchColors = useSearchColors();
  const pick = useStore(personPicker);
  const [query, setQuery] = useState("");
  // The members must not outlive the screen: a link here later, perhaps by another account, would list them.
  useEffect(() => () => personPicker.set(null), []);
  const shown = pick ? matchingMembers(pick.members, query) : [];
  const title = pick?.title ?? "Choose a person";
  const offersNobody = !!pick?.nobody && !query.trim();

  function choose(id: string | null) {
    pick?.choose(id);
    router.back();
  }

  return (
    <>
      <Stack.Screen
        options={{
          title,
          headerSearchBarOptions: {
            ...searchColors,
            placeholder: "Search members",
            hideWhenScrolling: false,
            onChangeText: (event) => setQuery(event.nativeEvent.text),
            onCancelButtonPress: () => setQuery(""),
          },
        }}
      />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button onPress={() => router.back()}>Cancel</Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Screen>
        <FormTitle title={title} />
        {pick && shown.length === 0 && !offersNobody ? (
          <Empty message={query.trim() ? "No one matches your search." : "No members to choose from."} />
        ) : null}
        {pick && (shown.length > 0 || offersNobody) ? (
          <RowGroup>
            {offersNobody ? (
              <Row
                label="Nobody"
                selected={pick.chosen === null}
                onPress={() => choose(null)}
                trailing={pick.chosen === null ? check : <></>}
                testID="fund-person-nobody"
              />
            ) : null}
            {shown.map((member) => (
              <Row
                key={member.id}
                label={member.name}
                leading={<Avatar initials={member.initials} size={40} photo={member.photo} />}
                selected={pick.chosen === member.id}
                onPress={() => choose(member.id)}
                trailing={pick.chosen === member.id ? check : <></>}
                testID={`fund-person-${member.id}`}
              />
            ))}
          </RowGroup>
        ) : null}
      </Screen>
    </>
  );
}
