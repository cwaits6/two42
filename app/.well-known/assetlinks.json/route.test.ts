import { afterEach, describe, expect, it, vi } from "vitest";

import { dynamic, GET } from "./route";

afterEach(() => vi.unstubAllEnvs());

const PLAY = Array(32).fill("A1").join(":");
const UPLOAD = Array(32).fill("0F").join(":");

async function listed(value: string): Promise<string[]> {
  vi.stubEnv("ANDROID_CERT_FINGERPRINTS", value);
  return (await GET().json())[0].target.sha256_cert_fingerprints;
}

describe("GET /.well-known/assetlinks.json", () => {
  it.each([
    ["unset", undefined],
    ["empty", ""],
    ["only separators", " , \n"],
    ["too short", PLAY.slice(3)],
    ["too long", `${PLAY}:A1`],
    ["not hex", PLAY.replace("A1", "G1")],
    ["without colons", PLAY.replaceAll(":", "")],
    ["one good and one malformed", `${PLAY},${UPLOAD.slice(3)}`],
  ])("is a 404 when ANDROID_CERT_FINGERPRINTS is %s", (_name, value) => {
    vi.stubEnv("ANDROID_CERT_FINGERPRINTS", value);
    expect(GET().status).toBe(404);
  });

  it("reads the variable per request, not when the site is built", () => {
    expect(dynamic).toBe("force-dynamic");
  });

  it("answers JSON, without a redirect, naming the store build and both keys", async () => {
    vi.stubEnv("ANDROID_CERT_FINGERPRINTS", `${PLAY},${UPLOAD}`);
    const response = GET();
    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("content-type")).toBe("application/json");
    expect(response.headers.get("cache-control")).toBe("public, max-age=3600");
    expect(await response.json()).toEqual([
      {
        relation: ["delegate_permission/common.handle_all_urls", "delegate_permission/common.get_login_creds"],
        target: {
          namespace: "android_app",
          package_name: "app.two42.mobile",
          sha256_cert_fingerprints: [PLAY, UPLOAD],
        },
      },
    ]);
  });

  it.each([
    ["a comma and a space", `${PLAY}, ${UPLOAD}`],
    ["a line break", `${PLAY}\n${UPLOAD}\n`],
    ["spaces", `  ${PLAY}  ${UPLOAD} `],
  ])("reads fingerprints separated by %s", async (_name, value) => {
    expect(await listed(value)).toEqual([PLAY, UPLOAD]);
  });

  it("answers in upper case and lists a repeated fingerprint once", async () => {
    expect(await listed(`${PLAY.toLowerCase()},${PLAY}`)).toEqual([PLAY]);
  });
});
