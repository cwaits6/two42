import { render } from "@testing-library/react-native";
import { StyleSheet, Text, useWindowDimensions } from "react-native";

import { AdaptiveRow, STACK_FONT_SCALE, stacksAt } from "./AdaptiveRow";

jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({
  __esModule: true,
  default: jest.fn(),
}));

const dimensions = jest.mocked(useWindowDimensions);

async function rowDirection(fontScale: number) {
  dimensions.mockReturnValue({ width: 390, height: 844, scale: 3, fontScale });
  const { toJSON } = await render(
    <AdaptiveRow>
      <Text>Henry Mockingham</Text>
      <Text>Yesterday</Text>
    </AdaptiveRow>,
  );
  const tree = toJSON();
  if (!tree || Array.isArray(tree)) throw new Error("expected one root view");
  return StyleSheet.flatten(tree.props.style).flexDirection;
}

describe("the large-text stacking rule", () => {
  it("keeps rows side by side below the threshold and stacks them from it on", () => {
    expect(stacksAt(1)).toBe(false);
    expect(stacksAt(1.3)).toBe(false);
    expect(stacksAt(STACK_FONT_SCALE)).toBe(true);
    expect(stacksAt(3.1)).toBe(true);
  });

  it("lays an adaptive row out side by side at the default text size", async () => {
    expect(await rowDirection(1)).toBe("row");
  });

  it("stacks an adaptive row at the largest text size", async () => {
    expect(await rowDirection(3.1)).toBe("column");
  });
});
