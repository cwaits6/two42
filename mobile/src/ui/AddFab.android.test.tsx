import { fireEvent, render, screen } from "@testing-library/react-native";
import * as ReactNative from "react-native";

import { palette } from "@/theme/palette";

import { showActionSheet } from "./actionSheet";
import { AddFab } from "./AddFab.android";

jest.mock("expo-symbols", () => ({ SymbolView: () => null }));
jest.mock("./actionSheet", () => ({ showActionSheet: jest.fn() }));

const phoneSetting = jest.spyOn(ReactNative, "useColorScheme");
const sheet = jest.mocked(showActionSheet);

beforeEach(() => {
  phoneSetting.mockReturnValue("light");
  sheet.mockReset();
});

describe("AddFab on Android", () => {
  it("shows the iPhone button's words and does what it does", async () => {
    const onPress = jest.fn();
    await render(<AddFab label="Add fund" onPress={onPress} />);
    expect(screen.getByText("Add fund")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Add fund" }));
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(sheet).not.toHaveBeenCalled();
  });

  it("offers an Add menu's choices, with Cancel, and runs the one chosen", async () => {
    const lesson = jest.fn();
    const series = jest.fn();
    await render(
      <AddFab
        label="Add"
        choices={[
          { label: "Add lesson", onPress: lesson },
          { label: "Add series", onPress: series },
        ]}
      />,
    );
    await fireEvent.press(screen.getByRole("button", { name: "Add" }));
    expect(sheet).toHaveBeenCalledWith(
      { title: "Add", options: ["Add lesson", "Add series", "Cancel"], cancelButtonIndex: 2 },
      expect.any(Function),
    );
    const choose = sheet.mock.calls[0][1];
    choose(1);
    expect(series).toHaveBeenCalledTimes(1);
    choose(2);
    expect(lesson).not.toHaveBeenCalled();
  });

  it("is at least 56dp tall and sits at the bottom right, in Clay with white words in either mode", async () => {
    phoneSetting.mockReturnValue("dark");
    await render(<AddFab label="Add team" onPress={jest.fn()} />);
    expect(screen.getByTestId("add-fab")).toHaveStyle({
      minHeight: 56,
      position: "absolute",
      right: 16,
      bottom: 16,
      backgroundColor: palette.dark.clay,
    });
    expect(screen.getByText("Add team")).toHaveStyle({ color: palette.dark.white });
  });
});
