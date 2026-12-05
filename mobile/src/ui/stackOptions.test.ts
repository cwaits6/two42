import { stackOptions } from "./stackOptions";

it("sets no header background, so the system draws the header and content scrolls under it", () => {
  expect(stackOptions).not.toHaveProperty("headerStyle");
  expect(stackOptions).not.toHaveProperty("headerTransparent", false);
});
