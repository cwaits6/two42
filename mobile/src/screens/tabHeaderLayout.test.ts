import { chipMaxWidth } from "./tabHeaderLayout";

describe("chipMaxWidth", () => {
  it("leaves room for the profile button on a phone", () => {
    expect(chipMaxWidth(393, 0)).toBe(393 - 32 - 44 - 12);
  });

  it("gives up more room when a leader has an add button", () => {
    expect(chipMaxWidth(393, 1)).toBe(chipMaxWidth(393, 0) - 52);
  });

  it("gives up room for each of the screen's buttons", () => {
    expect(chipMaxWidth(393, 2)).toBe(chipMaxWidth(393, 0) - 104);
  });

  it("stops growing on a wide window", () => {
    expect(chipMaxWidth(1366, 0)).toBe(420);
  });

  it("never shrinks to nothing", () => {
    expect(chipMaxWidth(200, 1)).toBe(120);
  });
});
