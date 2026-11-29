import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { StagingBanner } from "./StagingBanner";

describe("StagingBanner", () => {
  it("shows Staging on a staging deployment", () => {
    const html = renderToStaticMarkup(createElement(StagingBanner, { staging: true }));
    expect(html).toContain(">Staging</div>");
  });

  it("renders nothing anywhere else", () => {
    expect(renderToStaticMarkup(createElement(StagingBanner, { staging: false }))).toBe("");
  });

  it("is off when NEXT_PUBLIC_STAGING is unset", () => {
    expect(renderToStaticMarkup(createElement(StagingBanner))).toBe("");
  });
});
