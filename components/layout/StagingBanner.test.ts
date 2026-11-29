import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StagingBanner } from "./StagingBanner";

describe("StagingBanner", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("shows Staging on a staging deployment", () => {
    const html = renderToStaticMarkup(createElement(StagingBanner, { staging: true }));
    expect(html).toContain(">Staging</div>");
  });

  it("renders nothing anywhere else", () => {
    expect(renderToStaticMarkup(createElement(StagingBanner, { staging: false }))).toBe("");
  });

  // siteConfig reads the variable when lib/config loads, so load it afresh.
  it("is off when NEXT_PUBLIC_STAGING is unset", async () => {
    vi.stubEnv("NEXT_PUBLIC_STAGING", undefined);
    vi.resetModules();
    const { StagingBanner: Banner } = await import("./StagingBanner");
    expect(renderToStaticMarkup(createElement(Banner))).toBe("");
  });

  it("is on when NEXT_PUBLIC_STAGING is 1", async () => {
    vi.stubEnv("NEXT_PUBLIC_STAGING", "1");
    vi.resetModules();
    const { StagingBanner: Banner } = await import("./StagingBanner");
    expect(renderToStaticMarkup(createElement(Banner))).toContain(">Staging</div>");
  });
});
