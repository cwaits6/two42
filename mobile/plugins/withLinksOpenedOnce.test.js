/* global describe, it, expect, jest */
const { openLinksOnce } = require("./withLinksOpenedOnce");

const TEMPLATE = `package com.helloworld

import android.os.Bundle

class MainActivity : ReactActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    setTheme(R.style.AppTheme);
    super.onCreate(null)
  }
}
`;

describe("withLinksOpenedOnce", () => {
  const written = openLinksOnce(TEMPLATE);

  it("drops an old link before anything reads the intent", () => {
    const dropped = written.indexOf("intent.data = null");
    expect(dropped).toBeGreaterThan(written.indexOf("override fun onCreate("));
    expect(dropped).toBeLessThan(written.indexOf("super.onCreate(null)"));
    expect(written).toContain("savedInstanceState != null || (intent.flags and android.content.Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0");
  });

  it("keeps a newly opened link as the app's intent before passing it on", () => {
    expect(written).toMatch(/override fun onNewIntent\(intent: android\.content\.Intent\) \{\n\s+setIntent\(intent\)\n\s+super\.onNewIntent\(intent\)/);
  });

  it("changes nothing the second time, for a prebuild over an existing project", () => {
    expect(openLinksOnce(written)).toBe(written);
  });

  it.each([
    ["super.onCreate(null)", "super.onCreate(savedInstanceState)"],
    ["class MainActivity : ReactActivity()", "class MainActivity : OtherActivity()"],
  ])("stops the build when the template no longer has %s", (line, instead) => {
    expect(() => openLinksOnce(TEMPLATE.replace(line, instead))).toThrow(/Failed to match/);
  });

  it("is one of the app's plugins", () => {
    const config = jest.requireActual("../app.config").default({ config: {} });
    expect(config.plugins).toContain("./plugins/withLinksOpenedOnce");
  });
});
