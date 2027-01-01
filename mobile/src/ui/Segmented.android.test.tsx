import { render, screen } from "@testing-library/react-native";

import { Segmented } from "./Segmented";

jest.mock("@/theme/tokens", () => {
  // Read as the module loads, so it is set before any other file reads a token.
  jest.requireActual("react-native").Platform.OS = "android";
  return jest.requireActual("@/theme/tokens");
});
jest.mock("./Icon", () => {
  const { View } = jest.requireActual("react-native");
  return { Icon: ({ name }: { name: string }) => <View testID={`icon-${name}`} /> };
});

it("marks the choice made with a check, not only a color", async () => {
  await render(<Segmented options={[{ value: "now", label: "Publish now" }, { value: "draft", label: "Save as draft" }]} value="draft" onChange={() => {}} />);
  const [now, draft] = screen.getAllByRole("tab");
  const checks = (tab: typeof now) => tab.queryAll((view) => view.props.testID === "icon-check").length;
  expect([checks(now), checks(draft)]).toEqual([0, 1]);
  expect(draft.props.accessibilityState.selected).toBe(true);
});

it("lets a long choice wrap beside its check instead of running past the pill", async () => {
  const name = "Tuesday evening prayer and care team";
  await render(<Segmented options={[{ value: "team", label: name }, { value: "all", label: "Everyone" }]} value="team" onChange={() => {}} />);
  expect(screen.getByText(name)).toHaveStyle({ flexShrink: 1 });
});
