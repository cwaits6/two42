import { render, screen } from "@testing-library/react-native";

import { Button } from "./Button";

jest.mock("@/theme/tokens", () => {
  // Read as the module loads, so it is set before any other file reads a token.
  jest.requireActual("react-native").Platform.OS = "android";
  return jest.requireActual("@/theme/tokens");
});

it.each(["primary", "secondary", "plain", "danger"] as const)("makes a %s button with a short word a full target", async (kind) => {
  await render(<Button kind={kind} label="Edit" />);
  expect(screen.getByRole("button")).toHaveStyle({ minWidth: 48 });
});
