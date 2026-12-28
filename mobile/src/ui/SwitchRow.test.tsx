import { render, screen } from "@testing-library/react-native";

import { SwitchRow } from "./SwitchRow";

it("leaves the fade of a locked switch to the iPhone", async () => {
  await render(<SwitchRow label="Tell the group" value onChange={() => {}} disabled />);
  expect(screen.getByRole("switch")).not.toHaveStyle({ opacity: 0.5 });
});
