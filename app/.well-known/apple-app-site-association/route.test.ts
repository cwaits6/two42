import { afterEach, describe, expect, it, vi } from "vitest";

import { GET } from "./route";

afterEach(() => vi.unstubAllEnvs());

describe("GET /.well-known/apple-app-site-association", () => {
  it.each([[""], ["abc"], ["abcdefghij"], ["ABCDEFGHIJK"]])("is a 404 when APPLE_TEAM_ID is %j", async (team) => {
    vi.stubEnv("APPLE_TEAM_ID", team);
    const response = GET();
    expect(response.status).toBe(404);
  });

  it("answers JSON, without a redirect, naming both builds of the phone app", async () => {
    vi.stubEnv("APPLE_TEAM_ID", "AB12CD34EF");
    const response = GET();
    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("content-type")).toBe("application/json");
    const body = await response.json();
    expect(body.applinks.details).toHaveLength(1);
    expect(body.applinks.details[0].appIDs).toEqual(["AB12CD34EF.app.two42.mobile", "AB12CD34EF.app.two42.mobile.dev"]);
  });

  it("lets both builds save and fill the Messages key as a password for this host", async () => {
    vi.stubEnv("APPLE_TEAM_ID", "AB12CD34EF");
    const body = await GET().json();
    expect(body.webcredentials).toEqual({ apps: ["AB12CD34EF.app.two42.mobile", "AB12CD34EF.app.two42.mobile.dev"] });
  });

  it("lists only the paths the phone app opens, each exclusion before what it narrows", async () => {
    vi.stubEnv("APPLE_TEAM_ID", "AB12CD34EF");
    const body = await GET().json();
    const paths = body.applinks.details[0].components.map((c: { "/": string; exclude?: boolean }) =>
      c.exclude ? `!${c["/"]}` : c["/"],
    );
    expect(paths).toEqual([
      "/join/family/*",
      "/join/*",
      "/setup-account",
      "!/g/*/calendar/new",
      "!/g/*/calendar/*/*",
      "/g/*/calendar/*",
      "/g/*/announcements",
      "!/g/*/serving/*/*",
      "/g/*/serving/*",
      "/serving/go",
    ]);
  });
});
