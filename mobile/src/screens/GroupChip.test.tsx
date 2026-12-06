import { render, screen } from "@testing-library/react-native";
import * as ReactNative from "react-native";

import { palette } from "@/theme/palette";

import { GroupChip } from "./GroupChip";

jest.mock("expo-router", () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock("expo-symbols", () => ({ SymbolView: () => null }));
jest.mock("@/member/GroupContext", () => ({
  useGroup: () => ({ group: { name: "Best Group", color: "tile" } }),
}));

const phoneSetting = jest.spyOn(ReactNative, "useColorScheme");

describe("GroupChip", () => {
  it("shows the group's name in the light text color when the phone is dark", async () => {
    phoneSetting.mockReturnValue("dark");
    await render(<GroupChip />);
    expect(screen.getByText("Best Group")).toHaveStyle({ color: palette.dark.espresso });
    expect(screen.getByText("BG")).toHaveStyle({ color: palette.dark.white });
  });

  it("shows All groups in the light text color when the phone is dark", async () => {
    phoneSetting.mockReturnValue("dark");
    await render(<GroupChip all />);
    expect(screen.getByText("All groups")).toHaveStyle({ color: palette.dark.espresso });
  });

  it("keeps the dark text color when the phone is light", async () => {
    phoneSetting.mockReturnValue("light");
    await render(<GroupChip />);
    expect(screen.getByText("Best Group")).toHaveStyle({ color: palette.light.espresso });
  });

  it("changes the name's color when the phone switches while the app is open", async () => {
    phoneSetting.mockReturnValue("light");
    const { rerender } = await render(<GroupChip />);
    phoneSetting.mockReturnValue("dark");
    await rerender(<GroupChip />);
    expect(screen.getByText("Best Group")).toHaveStyle({ color: palette.dark.espresso });
  });
});
