import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BACKEND_JOB, backendCovers, backendResult } from "./backend-deployed.mjs";

describe("backendCovers", () => {
  const covers = (last) => backendCovers({ tag: "v1.2.0", last });

  it("passes when the tag's own backend deploy succeeded", () => {
    expect(covers({ tag: "v1.2.0", result: "success" })).toMatchObject({ ok: true });
  });

  it("passes when a newer release's backend deploy succeeded", () => {
    expect(covers({ tag: "v1.3.0", result: "success" })).toMatchObject({ ok: true });
  });

  it("refuses when the last backend deploy did not succeed", () => {
    for (const result of ["failure", "cancelled", "timed_out"]) {
      expect(covers({ tag: "v1.2.0", result })).toMatchObject({ ok: false });
      expect(covers({ tag: "v1.3.0", result })).toMatchObject({ ok: false });
    }
  });

  it("refuses when the last backend deploy was for an older release", () => {
    expect(covers({ tag: "v1.1.0", result: "success" })).toMatchObject({ ok: false });
  });

  it("refuses when no run deployed the backend", () => {
    expect(covers(null)).toMatchObject({ ok: false });
  });

  it("refuses anything but a release tag", () => {
    expect(backendCovers({ tag: "main", last: { tag: "v1.2.0", result: "success" } })).toMatchObject({ ok: false });
    expect(backendCovers({ tag: undefined, last: { tag: "v1.2.0", result: "success" } })).toMatchObject({ ok: false });
  });
});

describe("backendResult", () => {
  it("reads how the backend job ended", () => {
    expect(backendResult([{ name: BACKEND_JOB, conclusion: "success" }])).toBe("success");
    expect(backendResult([{ name: BACKEND_JOB, conclusion: "failure" }])).toBe("failure");
  });

  it("is null for a web-only run, which skips the job", () => {
    expect(backendResult([{ name: BACKEND_JOB, conclusion: "skipped" }])).toBeNull();
    expect(backendResult([])).toBeNull();
  });

  it("names a job the deploy workflow has", () => {
    const workflow = readFileSync(".github/workflows/deploy-release.yml", "utf8");
    expect(workflow).toContain(`name: ${BACKEND_JOB}\n`);
  });
});
