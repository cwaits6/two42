import { render, screen, within } from "@testing-library/react-native";
import { Text } from "react-native";

import { Screen } from "./Screen";

jest.mock("./KeyboardSpace", () => {
  const { View } = jest.requireActual("react-native");
  return { KeyboardSpace: ({ children }: { children: React.ReactNode }) => <View testID="keyboard-space">{children}</View> };
});

it("draws the page inside the space that ends where the Android keyboard starts", async () => {
  await render(
    <Screen>
      <Text>Notes</Text>
    </Screen>,
  );
  expect(within(screen.getByTestId("keyboard-space")).getByText("Notes")).toBeTruthy();
});
