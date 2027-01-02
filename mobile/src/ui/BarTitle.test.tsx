import { router, Stack } from "expo-router";
import { act, renderRouter, screen } from "expo-router/testing-library";
import { Text } from "react-native";

import { BarTitle } from "./BarTitle";

// The real stack, because it calls `headerTitle` inside its own render, where a hook in BarTitle would crash the page.
it("opens a page that sets it as its title", async () => {
  await renderRouter({
    _layout: () => <Stack />,
    index: () => <Text>Members</Text>,
    invite: () => (
      <>
        <Stack.Screen options={{ title: "Invite member", headerTitle: BarTitle }} />
        <Text>Form</Text>
      </>
    ),
  });
  await act(async () => router.push("/invite"));
  expect(screen.getByText("Form")).toBeTruthy();
  expect(screen.getByRole("header", { name: "Invite member" })).toBeTruthy();
});
