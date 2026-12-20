import { describe, expect, it } from "vitest";
import {
  findPermissionProblems,
  loadWorkflows,
  permissionMap,
} from "./check-workflow-permissions.mjs";

const caller = (permissions) => ({
  jobs: { sim: { uses: "./.github/workflows/called.yml", permissions } },
});

describe("reusable workflow permissions", () => {
  it("passes when the caller grants what every called job asks for", () => {
    const problems = findPermissionProblems({
      "caller.yml": caller({ contents: "read", actions: "write" }),
      "called.yml": {
        jobs: {
          a: { permissions: { actions: "read" } },
          b: { permissions: { actions: "write" } },
        },
      },
    });
    expect(problems).toEqual([]);
  });

  it("fails when a called job asks for more, even a job that would be skipped", () => {
    const problems = findPermissionProblems({
      "caller.yml": caller({ contents: "read", actions: "read" }),
      "called.yml": {
        jobs: {
          watch: {
            if: "github.event.schedule == 'x'",
            permissions: { actions: "write" },
          },
        },
      },
    });
    expect(problems).toEqual([
      "caller.yml job sim grants actions: read, but called.yml job watch asks for actions: write",
    ]);
  });

  it("treats a scope the caller leaves out as none", () => {
    const problems = findPermissionProblems({
      "caller.yml": caller({ contents: "read" }),
      "called.yml": { jobs: { report: { permissions: { issues: "write" } } } },
    });
    expect(problems).toHaveLength(1);
  });

  it("uses the called file's top-level permissions for a job with none of its own", () => {
    const problems = findPermissionProblems({
      "caller.yml": caller({ contents: "read" }),
      "called.yml": {
        permissions: { checks: "write" },
        jobs: { a: { "runs-on": "ubuntu-latest" } },
      },
    });
    expect(problems).toHaveLength(1);
  });

  it("uses the caller file's top-level permissions when the calling job has none", () => {
    const problems = findPermissionProblems({
      "caller.yml": {
        permissions: "read-all",
        jobs: { sim: { uses: "./.github/workflows/called.yml" } },
      },
      "called.yml": { jobs: { a: { permissions: { contents: "read" } } } },
    });
    expect(problems).toEqual([]);
  });

  it("reads read-all, write-all and an empty block", () => {
    expect(permissionMap("read-all").actions).toBe("read");
    expect(permissionMap("write-all")["id-token"]).toBe("write");
    expect(permissionMap({})).toEqual({});
    expect(permissionMap(undefined)).toBeNull();
  });

  it("reports a call to a workflow file that does not exist", () => {
    const problems = findPermissionProblems({
      "caller.yml": caller({ contents: "read" }),
    });
    expect(problems).toEqual([
      "caller.yml job sim calls called.yml, which does not exist",
    ]);
  });

  it("holds for this repository's workflows", () => {
    expect(findPermissionProblems(loadWorkflows(".github/workflows"))).toEqual(
      [],
    );
  });
});
