import { render, screen } from "@testing-library/react-native";
import { StyleSheet, Text } from "react-native";

import { PageBody } from "./PageBody.android";

jest.mock("./KeyboardSpace", () => {
  const { View } = jest.requireActual("react-native");
  return { KeyboardSpace: (props: object) => <View testID="keyboard-space" {...props} /> };
});

it("scrolls when its text is taller than the phone, and otherwise lays out as the iPhone's page does", async () => {
  await render(
    <PageBody style={[{ flex: 1, justifyContent: "center", gap: 16 }, { backgroundColor: "white" }]}>
      <Text>Link expired</Text>
    </PageBody>,
  );
  expect(screen.getByTestId("keyboard-space").props.top).toBe(true);
  const scroller = screen.getByTestId("keyboard-space").children[0] as unknown as { props: Record<string, never> };
  expect(StyleSheet.flatten(scroller.props.style)).toEqual({ flex: 1, backgroundColor: "white" });
  // Grows to the page, so a short page stays centered; never held to it, so a long one scrolls.
  expect(StyleSheet.flatten(scroller.props.contentContainerStyle)).toEqual({ flexGrow: 1, justifyContent: "center", gap: 16 });
});
