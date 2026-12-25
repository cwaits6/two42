import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { OTEL_PACKAGES } from "./holds.mjs";
import { allStable, cargoRequirement, npmProbe, otelTrace, peerAccepts, vercelNode } from "./verdicts.mjs";

const fixture = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
const json = (name) => JSON.parse(fixture(name));
const root = new URL("../../../", import.meta.url);
const packageJson = JSON.parse(readFileSync(new URL("package.json", root), "utf8"));

/** A copy of a registry reply that also lists the given versions. */
function withVersions(packument, ...versions) {
  const copy = structuredClone(packument);
  for (const version of versions) copy.versions[version] = {};
  return copy;
}

/** A copy of a registry reply with the latest version's peer range for `peer` replaced. */
function withPeer(packument, peer, range) {
  const copy = structuredClone(packument);
  const latest = copy["dist-tags"].latest;
  copy.versions[latest].peerDependencies = { ...copy.versions[latest].peerDependencies, [peer]: range };
  return copy;
}

describe("the ESLint watcher", () => {
  const base = {
    reads: "eslint-plugin-react",
    peer: "eslint",
    heldRange: "<10.0.0",
    readsPackument: json("eslint-plugin-react.json"),
    peerPackument: json("eslint.json"),
  };

  it("stands while eslint-plugin-react refuses ESLint 10, and logs the range it read", () => {
    const verdict = peerAccepts(base);
    expect(verdict.status).toBe("stands");
    expect(verdict.versions).toEqual({ "eslint-plugin-react": "7.37.5" });
    expect(verdict.log).toContain('"^3 || ^4 || ^5 || ^6 || ^7 || ^8 || ^9.7"');
    expect(verdict.log).toContain("eslint 10.17.0");
  });

  it("is gone once the newest eslint-plugin-react accepts ESLint 10", () => {
    const range = "^3 || ^4 || ^5 || ^6 || ^7 || ^8 || ^9.7 || ^10";
    const verdict = peerAccepts({ ...base, readsPackument: withPeer(base.readsPackument, "eslint", range) });
    expect(verdict.status).toBe("gone");
    expect(verdict.candidate).toBe("10.17.0");
  });

  it("is gone when eslint-plugin-react accepts ESLint 10 and not the newer ESLint 11", () => {
    const range = "^3 || ^4 || ^5 || ^6 || ^7 || ^8 || ^9.7 || ^10";
    const verdict = peerAccepts({
      ...base,
      readsPackument: withPeer(base.readsPackument, "eslint", range),
      peerPackument: withVersions(base.peerPackument, "11.0.0"),
    });
    expect(verdict.status).toBe("gone");
    expect(verdict.candidate).toBe("10.17.0");
    expect(verdict.log).toContain("eslint 10.17.0 is inside that range");
  });

  it("does not take a version inside the held range for one outside it", () => {
    const verdict = peerAccepts({ ...base, peerPackument: withVersions(base.peerPackument, "11.0.0") });
    expect(verdict.status).toBe("stands");
    expect(verdict.candidate).toBeUndefined();
    expect(verdict.log).toContain("eslint 11.0.0");
  });

  it("fails when the package has no such peer range, or the reply names no latest", () => {
    const noPeer = structuredClone(base.readsPackument);
    delete noPeer.versions["7.37.5"].peerDependencies;
    expect(() => peerAccepts({ ...base, readsPackument: noPeer })).toThrow(/no peer range for eslint/);
    expect(() => peerAccepts({ ...base, readsPackument: { versions: {} } })).toThrow(/names no latest/);
    expect(() => peerAccepts({ ...base, peerPackument: {} })).toThrow(/lists no versions/);
  });

  it("fails on a peer range it cannot read", () => {
    const odd = withPeer(base.readsPackument, "eslint", "9 - 10");
    expect(() => peerAccepts({ ...base, readsPackument: odd })).toThrow(/not a known form/);
  });
});

describe("the TypeScript watcher", () => {
  const base = {
    reads: "typescript-eslint",
    peer: "typescript",
    heldRange: "<7.0.0",
    readsPackument: json("typescript-eslint.json"),
    peerPackument: json("typescript.json"),
  };

  it("stands while typescript-eslint refuses TypeScript 7, and logs the range it read", () => {
    const verdict = peerAccepts(base);
    expect(verdict.status).toBe("stands");
    expect(verdict.versions).toEqual({ "typescript-eslint": "8.77.0" });
    expect(verdict.log).toContain('">=4.8.4 <6.1.0"');
  });

  it("is gone once the newest typescript-eslint accepts TypeScript 7", () => {
    const accepts = withPeer(base.readsPackument, "typescript", ">=4.8.4 <8.0.0");
    expect(peerAccepts({ ...base, readsPackument: accepts }).status).toBe("gone");
  });

  it("is gone when typescript-eslint accepts TypeScript 7.0 and not the newest, 7.1", () => {
    const peerPackument = withVersions(base.peerPackument, "7.0.4");
    expect(Object.keys(peerPackument.versions)).toContain("7.1.2");
    const verdict = peerAccepts({
      ...base,
      readsPackument: withPeer(base.readsPackument, "typescript", ">=4.8.4 <7.1.0"),
      peerPackument,
    });
    expect(verdict.status).toBe("gone");
    expect(verdict.candidate).toBe("7.0.4");
    expect(verdict.log).toContain("typescript 7.0.4 is inside that range");
  });
});

describe("the FullCalendar watcher", () => {
  const packuments = json("fullcalendar.json");
  const installed = Object.keys(packageJson.dependencies).filter((name) => name.startsWith("@fullcalendar/"));

  it("reads every FullCalendar package the project installs, luxon3 included", () => {
    expect(installed).toContain("@fullcalendar/luxon3");
    expect(Object.keys(packuments).sort()).toEqual([...installed].sort());
    const verdict = allStable({ heldRange: "<7.0.0", packuments });
    for (const name of installed) expect(verdict.log).toContain(name);
    expect(installed).toHaveLength(6);
  });

  it("stands while one package has no stable version 7", () => {
    const verdict = allStable({ heldRange: "<7.0.0", packuments });
    expect(verdict.status).toBe("stands");
    expect(verdict.log).toContain("@fullcalendar/luxon3");
  });

  it("is gone when every package's latest is a stable version 7", () => {
    const all = Object.fromEntries(
      Object.keys(packuments).map((name) => [name, { "dist-tags": { latest: "7.2.0" }, versions: { "7.2.0": {} } }]),
    );
    const verdict = allStable({ heldRange: "<7.0.0", packuments: all });
    expect(verdict.status).toBe("gone");
    expect(Object.keys(verdict.versions)).toHaveLength(6);
  });

  it("does not count a prerelease as stable", () => {
    const all = Object.fromEntries(
      Object.keys(packuments).map((name) => [name, { "dist-tags": { latest: "7.2.0" }, versions: { "7.2.0": {} } }]),
    );
    all["@fullcalendar/luxon3"] = { "dist-tags": { latest: "7.0.0-rc.1" }, versions: { "7.0.0-rc.1": {} } };
    expect(allStable({ heldRange: "<7.0.0", packuments: all }).status).toBe("stands");
  });

  it("fails with no package to read, or a reply with no latest", () => {
    expect(() => allStable({ heldRange: "<7.0.0", packuments: {} })).toThrow(/installs none/);
    expect(() => allStable({ heldRange: "<7.0.0", packuments: { "@fullcalendar/core": {} } })).toThrow(/names no latest/);
  });
});

describe("the Node watcher", () => {
  const page = fixture("vercel-node-versions.md");
  const base = { page, enginesNode: "26.x", reviewBy: "2027-04-01", today: "2026-12-28" };

  it("stands while Vercel lists nothing newer and the review date is ahead", () => {
    const verdict = vercelNode(base);
    expect(verdict.status).toBe("stands");
    expect(verdict.log).toContain("22.x, 24.x, 26.x");
  });

  it("is gone when Vercel lists a newer major", () => {
    const verdict = vercelNode({ ...base, page: `${page}\n- **28.x**\n` });
    expect(verdict).toMatchObject({ status: "gone", versions: { node: "28" } });
  });

  it("is due for review on and after the review date with nothing newer", () => {
    expect(vercelNode({ ...base, today: "2027-04-01" })).toMatchObject({
      status: "review",
      date: "2027-04-01",
      heldMajor: 26,
    });
    expect(vercelNode({ ...base, today: "2027-03-31" }).status).toBe("stands");
  });

  it("gives only the newer-Node verdict when the date has also passed", () => {
    const verdict = vercelNode({ ...base, page: `${page}\n- **28.x**\n`, today: "2027-06-01" });
    expect(verdict.status).toBe("gone");
  });

  it("fails when the page lists no versions or engines.node cannot be read", () => {
    expect(() => vercelNode({ ...base, page: "<html>moved</html>" })).toThrow(/format changed/);
    expect(() => vercelNode({ ...base, enginesNode: undefined })).toThrow(/engines.node/);
  });
});

describe("the rusqlite watcher", () => {
  const base = {
    reads: "openmls_sqlite_storage",
    crate: "rusqlite",
    heldRange: "<0.38.0",
    readsIndex: fixture("openmls_sqlite_storage.jsonl"),
    crateIndex: fixture("rusqlite.jsonl"),
  };

  it("is gone today: the newest stable openmls_sqlite_storage needs a rusqlite outside the held range", () => {
    const verdict = cargoRequirement(base);
    expect(verdict.status).toBe("gone");
    expect(verdict.versions).toEqual({ openmls_sqlite_storage: "0.4.0" });
    expect(verdict.range).toBe("^0.41");
  });

  it("stands while the newest stable release needs a rusqlite inside the held range", () => {
    const older = base.readsIndex
      .split("\n")
      .filter((line) => line && !JSON.parse(line).vers.startsWith("0.4.0"))
      .join("\n");
    const verdict = cargoRequirement({ ...base, readsIndex: older });
    expect(verdict.status).toBe("stands");
    expect(verdict.versions).toEqual({ openmls_sqlite_storage: "0.3.0" });
    expect(verdict.log).toContain('"^0.37"');
  });

  it("skips prereleases and yanked releases", () => {
    const yanked = base.readsIndex
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const release = JSON.parse(line);
        return JSON.stringify(release.vers === "0.4.0" ? { ...release, yanked: true } : release);
      })
      .join("\n");
    expect(cargoRequirement({ ...base, readsIndex: yanked }).versions).toEqual({ openmls_sqlite_storage: "0.3.0" });
  });

  it("fails on an empty index or a release that no longer depends on rusqlite", () => {
    expect(() => cargoRequirement({ ...base, readsIndex: "" })).toThrow(/lists no release/);
    const noDep = JSON.stringify({ name: "openmls_sqlite_storage", vers: "0.5.0", deps: [], yanked: false });
    expect(() => cargoRequirement({ ...base, readsIndex: noDep })).toThrow(/does not depend on rusqlite/);
  });
});

describe("the npm watcher, from the probe job's result", () => {
  it("is gone when the probe install passed, and stands when it still fails", () => {
    expect(npmProbe('{"status":"gone","version":"12.2.3"}')).toMatchObject({
      status: "gone",
      versions: { npm: "12.2.3" },
    });
    expect(npmProbe('{"status":"stands","version":"12.2.3"}').status).toBe("stands");
  });

  it("refuses a result that is missing or not in the exact shape", () => {
    expect(() => npmProbe("")).toThrow(/gave no result/);
    expect(() => npmProbe(undefined)).toThrow(/gave no result/);
    expect(() => npmProbe("gone")).toThrow(/not JSON/);
    expect(() => npmProbe('{"status":"gone","version":"12.2.3","title":"x"}')).toThrow(/expected shape/);
    expect(() => npmProbe('{"status":"maybe","version":"12.2.3"}')).toThrow(/expected shape/);
    expect(() => npmProbe('{"status":"gone","version":"12.2.3 [link](https://example.com)"}')).toThrow(/does not name a version/);
    expect(() => npmProbe('{"status":"gone","version":"12"}')).toThrow(/does not name a version/);
  });
});

describe("the OpenTelemetry watcher, from the probe job's result", () => {
  const versions = Object.fromEntries(OTEL_PACKAGES.map((name) => [name, "3.2.0"]));
  const result = (change = {}) => JSON.stringify({ status: "gone", versions, missing: [], reason: "traced", ...change });

  it("is gone when the build traced every package", () => {
    const verdict = otelTrace(result());
    expect(verdict.status).toBe("gone");
    expect(Object.keys(verdict.versions)).toHaveLength(5);
  });

  it("stands when packages are missing or the install or build failed, and says which", () => {
    const missing = otelTrace(result({ status: "stands", missing: ["forwarded-parse"], reason: "not-traced" }));
    expect(missing.status).toBe("stands");
    expect(missing.log).toContain("forwarded-parse");
    expect(otelTrace(result({ status: "stands", reason: "build-failed" })).log).toContain("the build failed");
    expect(otelTrace(result({ status: "stands", reason: "install-failed" })).log).toContain("the install failed");
  });

  it("refuses a result that is not in the exact shape", () => {
    expect(() => otelTrace("")).toThrow(/gave no result/);
    expect(() => otelTrace(result({ extra: 1 }))).toThrow(/expected shape/);
    expect(() => otelTrace(result({ versions: { ...versions, "left-pad": "1.0.0" } }))).toThrow(/expected shape/);
    expect(() => otelTrace(result({ versions: { ...versions, "@opentelemetry/api": "1.10.0-rc.0" } }))).toThrow(/expected shape/);
    expect(() => otelTrace(result({ versions: { ...versions, "@opentelemetry/api": "<b>1.0.0</b>" } }))).toThrow(/expected shape/);
    expect(() => otelTrace(result({ status: "stands", missing: ["not a package name"], reason: "not-traced" }))).toThrow(/expected shape/);
    expect(() => otelTrace(result({ reason: "other" }))).toThrow(/expected shape/);
  });

  it("refuses a result that says gone and also names a failure", () => {
    expect(() => otelTrace(result({ reason: "build-failed" }))).toThrow(/contradicts itself/);
    expect(() => otelTrace(result({ missing: ["forwarded-parse"] }))).toThrow(/contradicts itself/);
    expect(() => otelTrace(result({ status: "stands" }))).toThrow(/contradicts itself/);
  });
});
