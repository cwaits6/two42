import { fireEvent, render, screen } from "@testing-library/react-native";
import { Linking, Platform } from "react-native";

import { UpdateScreen } from "./UpdateScreen";

const open = jest.spyOn(Linking, "openURL");

const realOS = Platform.OS;

beforeEach(() => {
  open.mockReset();
  Platform.OS = "android";
});

afterAll(() => {
  Platform.OS = realOS;
});

describe("UpdateScreen on Android", () => {
  it("opens the app's page in the Play Store app", async () => {
    open.mockResolvedValue(undefined);
    await render(<UpdateScreen />);
    await fireEvent.press(screen.getByRole("button", { name: "Update in Google Play" }));
    expect(open.mock.calls).toEqual([["market://details?id=app.two42.mobile"]]);
  });

  it("opens the web page on a phone without the Play Store app", async () => {
    open.mockRejectedValueOnce(new Error("no handler")).mockResolvedValueOnce(undefined);
    await render(<UpdateScreen />);
    await fireEvent.press(screen.getByRole("button", { name: "Update in Google Play" }));
    expect(open.mock.calls).toEqual([
      ["market://details?id=app.two42.mobile"],
      ["https://play.google.com/store/apps/details?id=app.two42.mobile"],
    ]);
  });
});
