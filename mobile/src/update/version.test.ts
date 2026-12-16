import { isBelowMinimum } from "./version";

describe("isBelowMinimum", () => {
  it("is false at the minimum and above it", () => {
    expect(isBelowMinimum("0.40.0", "0.40.0")).toBe(false);
    expect(isBelowMinimum("0.40.1", "0.40.0")).toBe(false);
    expect(isBelowMinimum("1.0.0", "0.99.99")).toBe(false);
    expect(isBelowMinimum("0.40.0", "0.0.0")).toBe(false);
  });

  it("is true one patch, one minor or one major below", () => {
    expect(isBelowMinimum("0.40.0", "0.40.1")).toBe(true);
    expect(isBelowMinimum("0.39.9", "0.40.0")).toBe(true);
    expect(isBelowMinimum("0.99.99", "1.0.0")).toBe(true);
  });

  it("compares each part as a number, not as text", () => {
    expect(isBelowMinimum("0.9.0", "0.10.0")).toBe(true);
    expect(isBelowMinimum("0.10.0", "0.9.0")).toBe(false);
  });

  it("is false when either version can't be read", () => {
    for (const bad of [undefined, null, "", "1.2", "v1.2.3", "1.2.3-beta.1", "1.2.x", 3]) {
      expect(isBelowMinimum(bad, "9.9.9")).toBe(false);
      expect(isBelowMinimum("0.0.1", bad)).toBe(false);
    }
  });
});
