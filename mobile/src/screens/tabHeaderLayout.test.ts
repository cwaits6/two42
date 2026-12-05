import { chipMaxWidth } from "./tabHeaderLayout";

describe("chipMaxWidth", () => {
  it("leaves room for the profile button on a phone", () => {
    expect(chipMaxWidth(393, false)).toBe(393 - 32 - 44 - 12);
  });

  it("gives up more room when a leader has an add button", () => {
    expect(chipMaxWidth(393, true)).toBe(chipMaxWidth(393, false) - 52);
  });

  it("stops growing on a wide window", () => {
    expect(chipMaxWidth(1366, false)).toBe(420);
  });

  it("never shrinks to nothing", () => {
    expect(chipMaxWidth(200, true)).toBe(120);
  });
});
