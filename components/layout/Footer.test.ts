import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { GITHUB_URL, SELF_HOST_URL } from "@/components/landing/sections";
import { DEFAULT_SUPPORT_EMAIL } from "@/lib/config";
import { Footer } from "./Footer";

// The default fixture must not pick up an address from the machine running the tests.
vi.stubEnv("SUPPORT_EMAIL", "");
const html = renderToStaticMarkup(createElement(Footer));
vi.unstubAllEnvs();
const hrefs = [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1]);

describe("Footer", () => {
  it("links to GitHub, the self-host guide, Privacy, Terms and the contact address, nothing else", () => {
    expect(hrefs).toEqual([GITHUB_URL, SELF_HOST_URL, "/privacy", "/terms", `mailto:${DEFAULT_SUPPORT_EMAIL}`]);
  });

  it("sends Contact to the install's own Help address when one is set", () => {
    vi.stubEnv("SUPPORT_EMAIL", "help@example.org");
    try {
      expect(renderToStaticMarkup(createElement(Footer))).toContain('href="mailto:help@example.org"');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("carries the wordmark and the current year", () => {
    expect(html).toMatch(/two<span[^>]*>42<\/span>/);
    expect(html).toContain(`© ${new Date().getFullYear()} two42`);
  });

  it("shows the running version beside the copyright", () => {
    expect(html).toContain(`two42 · dev`);
  });
});
