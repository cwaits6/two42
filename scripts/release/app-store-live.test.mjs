import { generateKeyPairSync, verify } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  BUILD_JOB,
  PROMOTE_JOB,
  appStoreToken,
  decide,
  listDeployRuns,
  liveVersionFrom,
  liveVersionsUrl,
  pickTarget,
  runTitle,
  tagOfRun,
  webResult,
} from "./app-store-live.mjs";

const NOW = Date.parse("2026-12-16T12:00:00Z");
const MINUTE = 60_000;

// v1.1.0 changed the app; v1.2.0 and v1.3.0 are web-only; v1.4.0 changed it again.
const tags = ["v1.4.0", "v1.3.0", "v1.2.0", "v1.1.0", "v1.0.0"];
const appOf = { "v1.0.0": "a", "v1.1.0": "b", "v1.2.0": "b", "v1.3.0": "b", "v1.4.0": "c" };
const sameMobile = (a, b) => appOf[a] === appOf[b];

const check = (over) => decide({ live: "1.1.0", deployed: "1.0.0", tags, sameMobile, runs: [], now: NOW, ...over });
const finished = (tag, web, minutesAgo = 5) => ({
  tag,
  status: "completed",
  web,
  finishedAt: NOW - minutesAgo * MINUTE,
});

describe("decide", () => {
  it("releases nothing while no iPhone version is live", () => {
    expect(check({ live: null })).toMatchObject({ action: "none", level: "notice" });
  });

  it("releases the newest tag whose app matches the live version", () => {
    expect(check()).toEqual({ action: "deploy", tag: "v1.3.0" });
  });

  it("releases the live version's own tag when the next release changed the app", () => {
    expect(check({ live: "1.3.0", deployed: "1.2.0", tags: ["v1.4.0", "v1.3.0", "v1.2.0"] })).toEqual({
      action: "deploy",
      tag: "v1.3.0",
    });
  });

  it("never releases a tag whose app is newer than the live version", () => {
    for (const live of ["1.0.0", "1.1.0", "1.2.0", "1.3.0"]) {
      const decision = check({ live, deployed: "0.9.0" });
      expect(decision.tag).not.toBe("v1.4.0");
    }
  });

  it("releases nothing when the live version has no release tag", () => {
    expect(check({ live: "2.0.0" })).toMatchObject({ action: "none", level: "warning" });
    expect(check({ live: "1.0" })).toMatchObject({ action: "none", level: "warning" });
    expect(check({ live: "1.1.0; rm" })).toMatchObject({ action: "none", level: "warning" });
  });

  it("releases nothing when production already runs the target", () => {
    expect(check({ deployed: "1.3.0" })).toMatchObject({ action: "none", level: "notice" });
  });

  it("never puts an older release back", () => {
    expect(check({ deployed: "1.4.0" })).toMatchObject({ action: "none", level: "notice" });
  });

  it("releases nothing when production's version cannot be read", () => {
    expect(check({ deployed: null })).toMatchObject({ action: "none", level: "warning" });
    expect(check({ deployed: "dev" })).toMatchObject({ action: "none", level: "warning" });
    expect(check({ deployed: "1.0.0+abc1234" })).toMatchObject({ action: "none", level: "warning" });
  });

  it("waits while any deploy run is queued or running", () => {
    for (const status of ["queued", "in_progress", "waiting", "requested", "pending"]) {
      expect(check({ runs: [{ tag: "v1.4.0", status, finishedAt: NOW }] })).toMatchObject({ action: "none" });
    }
  });

  it("does not release a tag twice", () => {
    expect(check({ runs: [finished("v1.3.0", "success")] })).toMatchObject({ action: "none", level: "notice" });
  });

  it("does not retry a failed release, and fails the check only while the failure is new", () => {
    expect(check({ runs: [finished("v1.3.0", "failed", 10)] })).toMatchObject({ action: "none", level: "error" });
    expect(check({ runs: [finished("v1.3.0", "failed", 90)] })).toMatchObject({ action: "none", level: "warning" });
  });

  it("goes by the latest attempt", () => {
    const runs = [finished("v1.3.0", "failed", 90), finished("v1.3.0", "success", 30)];
    expect(check({ runs })).toMatchObject({ action: "none", level: "notice" });
  });

  it("releases after the run that migrated and left the website waiting", () => {
    expect(check({ runs: [finished("v1.3.0", "none"), finished("v1.2.0", "success")] })).toEqual({
      action: "deploy",
      tag: "v1.3.0",
    });
  });
});

describe("pickTarget", () => {
  it("is null for a version with no tag", () => {
    expect(pickTarget({ live: "9.9.9", tags, sameMobile })).toBeNull();
    expect(pickTarget({ live: null, tags, sameMobile })).toBeNull();
  });

  it("ignores tags older than the live version", () => {
    expect(pickTarget({ live: "1.4.0", tags, sameMobile: () => true })).toBe("v1.4.0");
  });
});

describe("liveVersionFrom", () => {
  const row = (versionString, appVersionState = "READY_FOR_DISTRIBUTION", platform = "IOS") => ({
    type: "appStoreVersions",
    attributes: { versionString, appVersionState, platform },
  });

  it("reads the one live iPhone version", () => {
    expect(liveVersionFrom({ data: [row("1.1.0")] })).toBe("1.1.0");
  });

  it("is null when none is live", () => {
    expect(liveVersionFrom({ data: [] })).toBeNull();
  });

  it("ignores a version in any other state, or for another platform", () => {
    expect(liveVersionFrom({ data: [row("1.2.0", "IN_REVIEW"), row("1.2.0", "PENDING_DEVELOPER_RELEASE")] })).toBeNull();
    expect(liveVersionFrom({ data: [row("1.2.0", "READY_FOR_DISTRIBUTION", "MAC_OS")] })).toBeNull();
    expect(liveVersionFrom({ data: [row("1.2.0", "IN_REVIEW"), row("1.1.0")] })).toBe("1.1.0");
  });

  it("refuses a response it cannot read", () => {
    expect(() => liveVersionFrom({ errors: [] })).toThrow();
    expect(() => liveVersionFrom(null)).toThrow();
    expect(() => liveVersionFrom({ data: [row("1.1.0"), row("1.2.0")] })).toThrow("more than one");
  });
});

describe("the App Store Connect request", () => {
  it("asks about one app's live iPhone versions", () => {
    const url = new URL(liveVersionsUrl("6841795810"));
    expect(url.origin + url.pathname).toBe(
      "https://api.appstoreconnect.apple.com/v1/apps/6841795810/appStoreVersions",
    );
    expect(url.searchParams.get("filter[platform]")).toBe("IOS");
    expect(url.searchParams.get("filter[appVersionState]")).toBe("READY_FOR_DISTRIBUTION");
  });

  it("refuses an app id that is not a number", () => {
    expect(() => liveVersionsUrl("1/../2")).toThrow();
  });

  it("reads this app's id from the phone app's submit settings", () => {
    const eas = JSON.parse(readFileSync("mobile/eas.json", "utf8"));
    expect(() => liveVersionsUrl(eas.submit.production.ios.ascAppId)).not.toThrow();
  });

  it("signs a five-minute ES256 token", () => {
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const pem = privateKey.export({ type: "pkcs8", format: "pem" });
    for (const key of [pem, pem.replace(/\n/g, "\\n")]) {
      const token = appStoreToken({ keyId: "KEY123", issuerId: "issuer-1", privateKey: key, now: NOW });
      const [head, claims, signature] = token.split(".");
      expect(JSON.parse(Buffer.from(head, "base64url").toString())).toEqual({ alg: "ES256", kid: "KEY123", typ: "JWT" });
      expect(JSON.parse(Buffer.from(claims, "base64url").toString())).toEqual({
        iss: "issuer-1",
        iat: NOW / 1000,
        exp: NOW / 1000 + 300,
        aud: "appstoreconnect-v1",
      });
      const valid = verify(
        "sha256",
        Buffer.from(`${head}.${claims}`),
        { key: publicKey, dsaEncoding: "ieee-p1363" },
        Buffer.from(signature, "base64url"),
      );
      expect(valid).toBe(true);
    }
  });
});

describe("deploy runs", () => {
  const workflow = readFileSync(".github/workflows/deploy-release.yml", "utf8");

  it("reads the tag from a run's title", () => {
    expect(tagOfRun(runTitle("v1.2.3", "web"))).toBe("v1.2.3");
    expect(tagOfRun(runTitle("v1.2.3", "everything"))).toBe("v1.2.3");
    expect(tagOfRun("Deploy release")).toBeNull();
    expect(tagOfRun("Deploy main (web)")).toBeNull();
  });

  it("matches the title the deploy workflow gives its runs", () => {
    expect(workflow).toContain(
      "run-name: Deploy ${{ github.event.release.tag_name || inputs.tag }} (${{ inputs.part || 'everything' }})",
    );
  });

  it("names jobs the deploy workflow has", () => {
    expect(workflow).toContain(`name: ${BUILD_JOB}\n`);
    expect(workflow).toContain(`name: ${PROMOTE_JOB}\n`);
  });

  it("reads every page when asked, and only the first otherwise", async () => {
    const pages = [Array.from({ length: 100 }, (_, i) => ({ id: i })), [{ id: 100 }]];
    const paths = [];
    const github = async (path) => {
      paths.push(path);
      return { workflow_runs: pages[Number(/[?&]page=(\d+)/.exec(path)[1]) - 1] ?? [] };
    };
    expect(await listDeployRuns(github, { all: true })).toHaveLength(101);
    expect(paths).toHaveLength(2);
    paths.length = 0;
    expect(await listDeployRuns(github, { all: false })).toHaveLength(100);
    expect(paths).toHaveLength(1);
  });

  it("tells a run that released the website from one that left it waiting", () => {
    const jobs = (build, promote) => [
      { name: "Resolve the release tag", conclusion: "success" },
      { name: BUILD_JOB, conclusion: build },
      { name: PROMOTE_JOB, conclusion: promote },
    ];
    expect(webResult(jobs("success", "success"))).toBe("success");
    expect(webResult(jobs("skipped", "skipped"))).toBe("none");
    expect(webResult(jobs("failure", "skipped"))).toBe("failed");
    expect(webResult(jobs("success", "failure"))).toBe("failed");
    expect(webResult(jobs("success", "cancelled"))).toBe("failed");
    expect(webResult([])).toBe("none");
  });
});
