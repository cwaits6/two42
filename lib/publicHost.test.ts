import { describe, expect, it } from "vitest";
import { appHref, isPublicPagePath, publicHostRedirect } from "@/lib/publicHost";

const split = { siteUrl: "https://app.two42.io", landingUrl: "https://two42.io" };
const oneHost = { siteUrl: "https://two42.io", landingUrl: "" };

describe("isPublicPagePath", () => {
  it("names the landing page, Privacy and Terms", () => {
    for (const p of ["/", "/privacy", "/terms"]) expect(isPublicPagePath(p), p).toBe(true);
  });

  it("includes the files those pages load", () => {
    for (const p of [
      "/_next/static/chunks/main.js",
      "/_next/image",
      "/_vercel/insights/script.js",
      "/favicon.ico",
      "/icon.svg",
      "/apple-icon.png",
      "/landing/calendar.png",
      "/brand/two42-wordmark.svg",
      "/.well-known/security.txt",
    ]) {
      expect(isPublicPagePath(p), p).toBe(true);
    }
  });

  it("includes the version check the public pages make, and no other route", () => {
    expect(isPublicPagePath("/api/version")).toBe(true);
    for (const p of ["/api/version/", "/api/version/x", "/api/versions", "/api"]) {
      expect(isPublicPagePath(p), p).toBe(false);
    }
  });

  it("leaves out every app page and route, feeds included", () => {
    for (const p of [
      "/login",
      "/dashboard",
      "/join/abc",
      "/setup-account",
      "/serving/go",
      "/privacy/extra",
      "/.well-known/assetlinks.json",
      "/api/auth/callback",
      "/api/calendar/feed.ics",
      "/api/supper-club/feed.ics",
      "/api/events/1/ics",
    ]) {
      expect(isPublicPagePath(p), p).toBe(false);
    }
  });
});

describe("publicHostRedirect", () => {
  it("sends an app path on the public host to the same path and query on the app host", () => {
    expect(publicHostRedirect("two42.io", "/join/abc123", "", split)).toBe("https://app.two42.io/join/abc123");
    expect(publicHostRedirect("two42.io", "/api/calendar/feed.ics", "?token=t&group=g", split)).toBe(
      "https://app.two42.io/api/calendar/feed.ics?token=t&group=g",
    );
    expect(publicHostRedirect("two42.io", "/login", "?redirect=%2Fdashboard", split)).toBe(
      "https://app.two42.io/login?redirect=%2Fdashboard",
    );
  });

  it("keeps a path that looks like another host on the app host", () => {
    expect(publicHostRedirect("two42.io", "//evil.example/x", "", split)).toBe("https://app.two42.io//evil.example/x");
  });

  it("serves the public pages on the public host", () => {
    for (const p of ["/", "/privacy", "/terms", "/icon.svg"]) {
      expect(publicHostRedirect("two42.io", p, "", split), p).toBeNull();
    }
  });

  it("never redirects on the app host or any other host", () => {
    for (const host of ["app.two42.io", "two42-staging.vercel.app", "two42-abc.vercel.app", "localhost"]) {
      expect(publicHostRedirect(host, "/login", "", split), host).toBeNull();
    }
  });

  it("does nothing with one host", () => {
    expect(publicHostRedirect("two42.io", "/login", "", oneHost)).toBeNull();
    expect(publicHostRedirect("two42.io", "/login", "", { ...oneHost, landingUrl: "https://two42.io" })).toBeNull();
  });

  it("does nothing when either value is malformed", () => {
    expect(publicHostRedirect("two42.io", "/login", "", { ...split, siteUrl: "not a url" })).toBeNull();
    expect(publicHostRedirect("two42.io", "/login", "", { ...split, landingUrl: "not a url" })).toBeNull();
  });
});

describe("appHref", () => {
  it("points at the app host when a public host is set", () => {
    expect(appHref("/login", split)).toBe("https://app.two42.io/login");
  });

  it("stays relative with one host", () => {
    expect(appHref("/login", oneHost)).toBe("/login");
  });
});
