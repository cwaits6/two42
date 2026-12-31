import { render, screen } from "@testing-library/react-native";

import { SwitchRow } from "./SwitchRow";

jest.mock("@/theme/tokens", () => {
  // Read as the module loads, so it is set before any other file reads a token.
  jest.requireActual("react-native").Platform.OS = "android";
  return jest.requireActual("@/theme/tokens");
});

it.each([true, false])("fades a switch that cannot be changed (on: %s)", async (value) => {
  await render(<SwitchRow label="Tell the group" value={value} onChange={() => {}} disabled />);
  expect(screen.getByLabelText("Tell the group")).toHaveStyle({ opacity: 0.5, minWidth: 48, minHeight: 48 });
});

it("leaves a switch that can be changed at full strength", async () => {
  await render(<SwitchRow label="Tell the group" value onChange={() => {}} />);
  expect(screen.getByLabelText("Tell the group")).not.toHaveStyle({ opacity: 0.5 });
  expect(screen.getByLabelText("Tell the group")).toHaveStyle({ minWidth: 48, minHeight: 48 });
});
