import { fireEvent, render, screen } from "@testing-library/react-native";
import { Linking } from "react-native";

import { MIN_TARGET } from "@/theme/tokens";

import { UpdateScreen } from "./UpdateScreen";

const open = jest.spyOn(Linking, "openURL");

beforeEach(() => {
  open.mockReset();
});

describe("UpdateScreen", () => {
  it("says to update, and recommends automatic updates", async () => {
    await render(<UpdateScreen />);
    expect(screen.getByRole("header", { name: "To keep using two42, update to the latest version" })).toBeTruthy();
    expect(screen.getByText(/Turn on automatic updates in your phone's settings/)).toBeTruthy();
  });

  it("opens the app's App Store page", async () => {
    open.mockResolvedValue(undefined);
    await render(<UpdateScreen />);
    await fireEvent.press(screen.getByRole("button", { name: "Update in the App Store" }));
    expect(open).toHaveBeenCalledWith("https://apps.apple.com/app/id6841795810");
    expect(screen.queryByText(/Couldn't open/)).toBeNull();
  });

  it("says what to do when the store doesn't open", async () => {
    open.mockRejectedValue(new Error("no handler"));
    await render(<UpdateScreen />);
    await fireEvent.press(screen.getByRole("button", { name: "Update in the App Store" }));
    expect(await screen.findByText("Couldn't open the App Store. Open it yourself and search for two42.")).toBeTruthy();
  });

  it("has one button, at least the smallest touch target tall", async () => {
    await render(<UpdateScreen />);
    const buttons = screen.getAllByRole("button");
    expect(buttons).toHaveLength(1);
    expect(buttons[0]).toHaveStyle({ minHeight: MIN_TARGET + 8 });
  });
});
