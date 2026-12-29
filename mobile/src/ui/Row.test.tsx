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
  beforeEach(() => {
    dimensions.mockReturnValue({ width: 390, height: 844, scale: 3, fontScale: 1 });
  });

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

  /** The styles of the label side and of the line it shares with the pill. */
  function parts(label: string) {
    const line = hostParent(screen.getByTestId("row-count"));
    let side = screen.getByText(label);
    while (hostParent(side) && hostParent(side) !== line) side = hostParent(side)!;
    expect(hostParent(side)).toBe(line);
    return { line: StyleSheet.flatten(line!.props.style), side: StyleSheet.flatten(side.props.style) };
  }

  // Jest does no layout, so these pin the styles; the tab flow checks the drawn height.
  it.each([
    [1, 75 + 34, 75],
    [1.3, 97.5 + 34, 97.5],
    [2, 150, 150],
    [3.1, 150, 150],
  ])("starts the label at its longest word and lets the pill wrap below it, at text scale %s", async (fontScale, withIcon, plain) => {
    dimensions.mockReturnValue({ width: 390, height: 844, scale: 3, fontScale });
    const view = await render(<Row icon="prayer" label="Prayer" count="120 waiting" onPress={() => {}} testID="row" />);
    const { line, side } = parts("Prayer");
    expect(side.flexBasis).toBeCloseTo(withIcon);
    expect(line).toMatchObject({ flexWrap: "wrap", justifyContent: "flex-end", flexBasis: 0 });
    expect(StyleSheet.flatten(screen.getByTestId("row-count").props.style).maxWidth).toBe("100%");
    await view.rerender(<Row label="Prayer" count="120 waiting" onPress={() => {}} testID="row" />);
    expect(parts("Prayer").side.flexBasis).toBeCloseTo(plain);
  });

  it("never cuts off a long label beside a count", async () => {
    const label = "Requests from people who asked to join the group";
    await render(<Row label={label} count="3 waiting" onPress={() => {}} testID="row" />);
    parts(label);
    expect(screen.getByText(label).props.numberOfLines).toBeUndefined();
  });

  it("gives a row without a count no starting width of its own", async () => {
    await render(<Row label="Prayer" onPress={() => {}} testID="row" />);
    const side = hostParent(hostParent(screen.getByText("Prayer"))!)!;
    expect(hostParent(side)).toBe(screen.getByTestId("row"));
    expect(StyleSheet.flatten(side.props.style).flexBasis).toBeUndefined();
  });
});
