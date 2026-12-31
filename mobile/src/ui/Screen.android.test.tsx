import { render, screen, within } from "@testing-library/react-native";
import { createRef } from "react";
import { Text, type ScrollViewInstance } from "react-native";

import type { KeyboardSpaceProps } from "./KeyboardSpace";
import { Screen } from "./Screen";

let mockScroll: KeyboardSpaceProps["scroll"];
jest.mock("./KeyboardSpace", () => {
  const { View } = jest.requireActual("react-native");
  return {
    KeyboardSpace: ({ children, scroll }: KeyboardSpaceProps) => {
      mockScroll = scroll;
      return <View testID="keyboard-space">{children}</View>;
    },
  };
});

it("draws the page inside the space that ends where the Android keyboard starts", async () => {
  await render(
    <Screen>
      <Text>Notes</Text>
    </Screen>,
  );
  expect(within(screen.getByTestId("keyboard-space")).getByText("Notes")).toBeTruthy();
});

it("gives its scroll view to that space, to show the field being typed in, and to the page that asks for it", async () => {
  const scrollRef = createRef<ScrollViewInstance>();
  await render(
    <Screen scrollRef={scrollRef}>
      <Text>Notes</Text>
    </Screen>,
  );
  expect(scrollRef.current).toHaveProperty("scrollTo");
  expect(mockScroll?.current).toBe(scrollRef.current);
});
