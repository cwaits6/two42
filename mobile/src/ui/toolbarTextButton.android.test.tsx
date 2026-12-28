import { render } from "@testing-library/react-native";
import type { ComponentType } from "react";

import { palette } from "@/theme/palette";

/** What the patched library file asks @expo/ui to draw. */
const mockTextButton = jest.fn();
const mockVisibility = jest.fn();

jest.mock("../../node_modules/expo-router/build/optional-libraries/expo-ui", () => ({
  requireExpoUI: () => ({
    expoUI: {
      Text: () => null,
      TextButton: (props: unknown) => {
        mockTextButton(props);
        return null;
      },
    },
    modifiers: { semantics: (options: unknown) => ({ semantics: options }) },
  }),
}));
jest.mock("../../node_modules/expo-router/build/toolbar/AnimatedItemContainer", () => ({
  AnimatedItemContainer: ({ visible, children }: { visible: boolean; children: React.ReactNode }) => {
    mockVisibility(visible);
    return children;
  },
}));

type ButtonProps = {
  label?: string;
  onPress?: () => void;
  hidden?: boolean;
  disabled?: boolean;
  tintColor?: string;
  accessibilityLabel?: string;
};
const { NativeToolbarButton } = jest.requireActual<{ NativeToolbarButton: ComponentType<ButtonProps> }>(
  "../../node_modules/expo-router/build/layouts/stack-utils/toolbar/StackToolbarButton/native.android",
);

beforeEach(() => {
  mockTextButton.mockReset();
  mockVisibility.mockReset();
});

describe("a top bar button with words and no icon on Android", () => {
  it("shows its words in the bar's color and does what it does", async () => {
    const onPress = jest.fn();
    await render(<NativeToolbarButton label="Save" onPress={onPress} tintColor={palette.light.clayText} />);
    const button = mockTextButton.mock.calls[0][0];
    expect(button.children.props).toMatchObject({ children: "Save", maxLines: 1 });
    expect(button.colors.contentColor).toBe(palette.light.clayText);
    expect(button.enabled).toBe(true);
    expect(mockVisibility).toHaveBeenLastCalledWith(true);
    button.onClick();
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("is off and hidden when the screen says so", async () => {
    await render(<NativeToolbarButton label="Save" disabled hidden />);
    expect(mockTextButton.mock.calls[0][0].enabled).toBe(false);
    expect(mockVisibility).toHaveBeenLastCalledWith(false);
  });

  it("is read by its spoken name only when it has one", async () => {
    await render(<NativeToolbarButton label="Save" accessibilityLabel="Save lesson" />);
    expect(mockTextButton.mock.calls[0][0].modifiers).toEqual([{ semantics: { contentDescription: "Save lesson" } }]);
    await render(<NativeToolbarButton label="Edit" />);
    expect(mockTextButton.mock.calls[1][0].modifiers).toBeUndefined();
  });

  it("draws nothing without words", async () => {
    await render(<NativeToolbarButton />);
    expect(mockTextButton).not.toHaveBeenCalled();
  });
});
