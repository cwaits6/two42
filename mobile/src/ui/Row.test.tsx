import { render, screen } from "@testing-library/react-native";
import { StyleSheet, Switch, useWindowDimensions } from "react-native";

import { Row, rowAccessibilityLabel } from "./Row";

jest.mock("expo-symbols", () => ({ SymbolView: () => null }));
jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({
  __esModule: true,
  default: jest.fn(() => ({ width: 390, height: 844, scale: 3, fontScale: 1 })),
}));

const dimensions = jest.mocked(useWindowDimensions);
type Node = ReturnType<typeof screen.getByTestId>;

/** The nearest native view a node sits in. */
function hostParent(node: Node): Node | null {
  let parent = node.parent;
  while (parent && typeof parent.type !== "string") parent = parent.parent;
  return parent;
}

it("reads a pressable row by its own accessibility label when it has one", async () => {
  await render(<Row label="Ruth Seedly" accessibilityLabel="Add Ruth Seedly" onPress={() => {}} />);
  expect(screen.getByRole("button").props.accessibilityLabel).toBe("Add Ruth Seedly");
});

describe("rowAccessibilityLabel", () => {
  it.each([
    ["Prayer", null, null, "Prayer"],
    ["Prayer", "1 new", null, "Prayer, 1 new"],
    ["Prayer", "1 new", "Open requests", "Prayer, 1 new, Open requests"],
    ["Settings", "", "Email", "Settings, Email"],
  ])("reads %s with count %s and detail %s as %s", (label, count, detail, spoken) => {
    expect(rowAccessibilityLabel(label, count, detail)).toBe(spoken);
  });
});

describe("Row", () => {
  it("shows the count in a pill on the right, and reads it with the label", async () => {
    await render(<Row label="Prayer" count="1 new" onPress={() => {}} testID="row" />);
    expect(screen.getByRole("button")).toHaveProp("accessibilityLabel", "Prayer, 1 new");
    expect(screen.getByTestId("row-count")).toHaveTextContent("1 new");
  });

  it("shows no pill without a count", async () => {
    await render(<Row label="Prayer" count={null} onPress={() => {}} testID="row" />);
    expect(screen.queryByTestId("row-count")).toBeNull();
    expect(screen.getByRole("button")).toHaveProp("accessibilityLabel", "Prayer");
  });

  it("reads a row that opens nothing, with a count, as one element", async () => {
    await render(<Row label="Requests" count="2 waiting" testID="row" />);
    expect(screen.getByTestId("row")).toHaveProp("accessible", true);
    expect(screen.getByTestId("row")).toHaveProp("accessibilityLabel", "Requests, 2 waiting");
  });

  it("keeps a control in a row that opens nothing reachable", async () => {
    await render(<Row label="Reminders" count="2" trailing={<Switch value={false} />} testID="row" />);
    expect(screen.getByTestId("row")).toHaveProp("accessible", false);
  });

  it("keeps the pill beside the label at the largest text sizes", async () => {
    dimensions.mockReturnValue({ width: 390, height: 844, scale: 3, fontScale: 3.1 });
    await render(<Row label="Group settings" count="2 waiting" onPress={() => {}} testID="row" />);
    const row = screen.getByTestId("row");
    const pill = screen.getByTestId("row-count");
    // At this size the label column stacks; the pill sits in the row beside it, never inside it.
    expect(hostParent(pill)).toBe(row);
    expect(hostParent(screen.getByText("Group settings"))).not.toBe(row);
  });

  it("caps a long count's pill so the label keeps most of a narrow row", async () => {
    dimensions.mockReturnValue({ width: 320, height: 568, scale: 2, fontScale: 3.1 });
    await render(<Row label="Group settings" count="120 waiting" onPress={() => {}} testID="row" />);
    const pill = StyleSheet.flatten(screen.getByTestId("row-count").props.style);
    expect(pill.maxWidth).toBe("40%");
    expect(pill.flexShrink).toBe(1);
  });
});
