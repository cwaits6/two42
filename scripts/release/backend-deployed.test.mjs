import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BACKEND_JOB, backendCovers, backendResult, lastBackendDeploy } from "./backend-deployed.mjs";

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

describe("lastBackendDeploy", () => {
  const run = (id, tag, part, updated) => ({
    id,
    display_title: `Deploy ${tag} (${part})`,
    status: "completed",
    updated_at: updated,
  });
  const backend = (conclusion, completed) => [{ name: BACKEND_JOB, conclusion, completed_at: completed }];
  const fakeGithub = (runs, jobsById) => async (path) =>
    path.includes("/jobs") ? { jobs: jobsById[/runs\/(\d+)\/jobs/.exec(path)[1]] ?? [] } : { workflow_runs: runs };

  it("takes the backend job that finished last, not the run listed first", async () => {
    // Run 1 is an older release re-run after run 2: listed second, finished last.
    const github = fakeGithub(
      [run(2, "v1.3.0", "everything", "2026-12-01T10:10:00Z"), run(1, "v1.2.0", "everything", "2026-12-02T09:10:00Z")],
      { 1: backend("success", "2026-12-02T09:05:00Z"), 2: backend("success", "2026-12-01T10:05:00Z") },
    );
    expect(await lastBackendDeploy(github)).toEqual({ tag: "v1.2.0", result: "success" });
  });

  it("skips web-only runs and runs with no release tag", async () => {
    const github = fakeGithub(
      [
        run(3, "v1.3.0", "web", "2026-12-03T10:00:00Z"),
        { id: 4, display_title: "Deploy release", status: "completed", updated_at: "2026-12-03T11:00:00Z" },
        run(2, "v1.2.0", "everything", "2026-12-01T10:10:00Z"),
      ],
      { 3: backend("skipped", null), 2: backend("success", "2026-12-01T10:05:00Z") },
    );
    expect(await lastBackendDeploy(github)).toEqual({ tag: "v1.2.0", result: "success" });
  });

  it("reads past the first page, where a late re-run of an old run can sit", async () => {
    const firstPage = Array.from({ length: 100 }, (_, i) => run(1000 + i, "v1.3.0", "web", "2026-12-03T10:00:00Z"));
    firstPage[0] = run(2, "v1.3.0", "everything", "2026-12-01T10:10:00Z");
    const pages = { 1: firstPage, 2: [run(1, "v1.2.0", "everything", "2026-12-04T09:10:00Z")] };
    const jobs = { 1: backend("failure", "2026-12-04T09:05:00Z"), 2: backend("success", "2026-12-01T10:05:00Z") };
    const github = async (path) =>
      path.includes("/jobs")
        ? { jobs: jobs[/runs\/(\d+)\/jobs/.exec(path)[1]] ?? backend("skipped", null) }
        : { workflow_runs: pages[/[?&]page=(\d+)/.exec(path)[1]] ?? [] };
    expect(await lastBackendDeploy(github)).toEqual({ tag: "v1.2.0", result: "failure" });
  });

  it("is null when no run deployed the backend", async () => {
    expect(await lastBackendDeploy(fakeGithub([], {}))).toBeNull();
  });
});
