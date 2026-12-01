import { assertDemoModeAllowed } from "./app.config";

describe("the demo build switch", () => {
  it("is refused in any EAS build, local or cloud", () => {
    expect(() => assertDemoModeAllowed({ EXPO_PUBLIC_DEMO_MODE: "1", EAS_BUILD: "true" })).toThrow(/CI simulator builds only/);
    expect(() => assertDemoModeAllowed({ EXPO_PUBLIC_DEMO_MODE: "1", EAS_BUILD_PROFILE: "production" })).toThrow();
  });

  it("is allowed for a plain prebuild, and nothing is refused without it", () => {
    expect(() => assertDemoModeAllowed({ EXPO_PUBLIC_DEMO_MODE: "1" })).not.toThrow();
    expect(() => assertDemoModeAllowed({ EAS_BUILD: "true", EAS_BUILD_PROFILE: "production" })).not.toThrow();
  });
});
