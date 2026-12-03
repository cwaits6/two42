const BUILD_VARS = ["EXPO_PUBLIC_DEMO_MODE", "EAS_BUILD", "EAS_BUILD_PROFILE"] as const;

/** Loads app.config.ts the way the Expo CLI does, with only the given build variables set. */
function loadConfig(env: Partial<Record<(typeof BUILD_VARS)[number], string>>) {
  const saved = BUILD_VARS.map((name) => [name, process.env[name]] as const);
  for (const name of BUILD_VARS) delete process.env[name];
  Object.assign(process.env, env);
  try {
    jest.isolateModules(() => {
      jest.requireActual("./app.config");
    });
  } finally {
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

describe("the demo build switch", () => {
  it("stops the config from loading in any EAS build, local or cloud", () => {
    expect(() => loadConfig({ EXPO_PUBLIC_DEMO_MODE: "1", EAS_BUILD: "true" })).toThrow(/CI simulator builds only/);
    expect(() => loadConfig({ EXPO_PUBLIC_DEMO_MODE: "1", EAS_BUILD_PROFILE: "production" })).toThrow(
      /CI simulator builds only/,
    );
  });

  it("is allowed for a plain prebuild, and nothing is refused without it", () => {
    expect(() => loadConfig({ EXPO_PUBLIC_DEMO_MODE: "1" })).not.toThrow();
    expect(() => loadConfig({ EAS_BUILD: "true", EAS_BUILD_PROFILE: "production" })).not.toThrow();
  });
});

describe("the Expo project", () => {
  it("is named in the config, so push tokens and `eas` work without any environment", () => {
    let config: { extra?: { eas?: { projectId?: string } } } = {};
    const saved = BUILD_VARS.map((name) => [name, process.env[name]] as const);
    for (const name of BUILD_VARS) delete process.env[name];
    try {
      jest.isolateModules(() => {
        const { default: build, EAS_PROJECT_ID } = jest.requireActual("./app.config");
        config = build({ config: {} });
        expect(config.extra?.eas?.projectId).toBe(EAS_PROJECT_ID);
      });
    } finally {
      for (const [name, value] of saved) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
    expect(config.extra?.eas?.projectId).toMatch(/^[0-9a-f-]{36}$/);
  });
});
