import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const workflows = {
  "supabase.yml": parse(read(".github/workflows/supabase.yml")),
  "mobile-mls-binaries.yml": parse(read(".github/workflows/mobile-mls-binaries.yml")),
};
const renovate = read("renovate.json5");

const jobs = Object.entries(workflows).flatMap(([file, workflow]) =>
  Object.entries(workflow.jobs).map(([id, job]) => ({ file, id, job, workflow })),
);
const job = (file, id) => jobs.find((j) => j.file === file && j.id === id);
const text = (value) => JSON.stringify(value);

/** Jobs that read the App key: the only ones that can commit. */
const keyJobs = jobs.filter(({ job: j }) => text(j).includes("secrets.APP_PRIVATE_KEY"));
const scriptJobs = keyJobs.filter(({ id }) => id !== "commit-types");

/** A rule of renovate.json5, as text, found by its description. */
function rule(description) {
  const start = renovate.indexOf(`"description": "${description}`);
  expect(start).toBeGreaterThan(-1);
  return renovate.slice(start, renovate.indexOf("}", start));
}

describe("the jobs that commit", () => {
  it("are the four that are meant to", () => {
    expect(keyJobs.map((j) => `${j.file}:${j.id}`).sort()).toEqual([
      "mobile-mls-binaries.yml:commit-library",
      "mobile-mls-binaries.yml:commit-notices",
      "supabase.yml:commit-phone-library",
      "supabase.yml:commit-types",
    ]);
  });

  it.each(keyJobs)("$id starts only for a pull request Renovate opened from this repository", ({ job: j }) => {
    expect(j.if).toContain("github.event_name == 'pull_request'");
    expect(j.if).toContain("github.event.pull_request.user.login == 'renovate[bot]'");
    expect(j.if).toContain("github.event.pull_request.head.repo.full_name == github.repository");
    expect(j.if).not.toContain("||");
  });

  it.each(keyJobs)("$id holds no write access of its own", ({ job: j, workflow }) => {
    const permissions = j.permissions ?? workflow.permissions;
    expect(permissions).toBeDefined();
    expect(Object.values(permissions).filter((level) => level !== "read")).toEqual([]);
  });

  it.each(keyJobs)("$id installs and runs nothing from the pull request", ({ id, job: j }) => {
    for (const step of j.steps) {
      const uses = step.uses?.split("@")[0];
      if (uses) {
        expect(["actions/checkout", "actions/download-artifact", "actions/create-github-app-token"]).toContain(uses);
      }
      if (uses === "actions/checkout") {
        // The base branch's copy of the commit script, never the pull request's.
        expect(step.with.ref).toBe("${{ github.event.pull_request.base.ref }}");
        expect(step.with["sparse-checkout"]).toBe("scripts/ci");
        expect(step.with["persist-credentials"]).toBe(false);
      }
      if (step.run) expect(step.run).not.toMatch(/\b(npm|npx|cargo|deno|yarn|pnpm|pip|make|bash|sh)\b|\.\//);
      if (step.env?.GH_TOKEN && id !== "commit-types") {
        expect(step.run).toBe("node scripts/ci/commit-generated-files.mjs");
      }
    }
  });

  it.each(scriptJobs)("$id hands the script the head its files were made from", ({ job: j }) => {
    const step = j.steps.find((s) => s.env?.GH_TOKEN);
    expect(step.env.HEAD_SHA).toBe("${{ github.event.pull_request.head.sha }}");
    expect(step.env.HEAD_REF).toBe("${{ github.event.pull_request.head.ref }}");
    expect(step.env.PR_NUMBER).toBe("${{ github.event.pull_request.number }}");
  });

  it.each([
    ["mobile-mls-binaries.yml", "commit-notices", "licenses", "needs.notices.outputs.stale == 'true'"],
    ["supabase.yml", "commit-phone-library", "phone", "needs.deno-test.outputs.phone-fix == 'true'"],
    ["mobile-mls-binaries.yml", "commit-library", "library", "needs.changes.outputs.library == 'true'"],
  ])("%s:%s commits its own set, and only when there are files to commit", (file, id, set, last) => {
    const { job: j } = job(file, id);
    expect(j.steps.find((s) => s.env?.GH_TOKEN).env.SET).toBe(set);
    const clauses = j.if.split("&&").map((clause) => clause.trim());
    expect(clauses[0]).toBe("!cancelled()");
    expect(clauses.at(-1)).toBe(last);
  });

  it("commits the library only when both libraries of the head were built, and never fails for a build", () => {
    const { job: j } = job("mobile-mls-binaries.yml", "commit-library");
    expect(j.needs).toEqual(["changes", "ios", "android"]);
    expect(j.if).toContain("needs.changes.outputs.library == 'true'");
    const guard = j.steps[0];
    expect(guard.id).toBe("builds");
    expect(guard.env).toEqual({ IOS: "${{ needs.ios.outputs.built }}", ANDROID: "${{ needs.android.outputs.built }}" });
    expect(guard.run).toContain('[ "$IOS" = true ] && [ "$ANDROID" = true ]');
    expect(guard.run).not.toContain("exit 1");
    for (const step of j.steps.slice(1)) expect(step.if).toBe("steps.builds.outputs.built == 'true'");
  });
});

describe("the jobs that make the files", () => {
  const makers = [
    job("mobile-mls-binaries.yml", "test"),
    job("mobile-mls-binaries.yml", "changes"),
    job("mobile-mls-binaries.yml", "notices"),
    job("mobile-mls-binaries.yml", "ios"),
    job("mobile-mls-binaries.yml", "android"),
    job("supabase.yml", "deno-test"),
  ];

  it.each(makers)("$id is read-only and holds no secret", ({ job: j, workflow }) => {
    expect(j.permissions ?? workflow.permissions).toEqual({ contents: "read" });
    expect(text(j)).not.toContain("secrets.");
    expect(j.environment).toBeUndefined();
  });

  it.each([
    ["mobile-mls-binaries.yml", "ios"],
    ["mobile-mls-binaries.yml", "android"],
    ["supabase.yml", "deno-test"],
  ])("%s:%s checks out the head on a Renovate pull request, the default elsewhere", (file, id) => {
    const { steps } = job(file, id).job;
    expect(steps.find((s) => s.uses?.startsWith("actions/checkout@")).with.ref).toBe(
      "${{ (github.event.pull_request.user.login == 'renovate[bot]'" +
        " && github.event.pull_request.head.repo.full_name == github.repository" +
        " && github.event.pull_request.head.sha) || '' }}",
    );
  });

  it("writes the license list from the head the bot commits it to", () => {
    const { steps } = job("mobile-mls-binaries.yml", "notices").job;
    expect(steps[0].with.ref).toBe("${{ github.event.pull_request.head.sha }}");
  });

  it.each(["ios", "android"])("uploads the %s library before the comparison that can fail the job", (id) => {
    const { job: j } = job("mobile-mls-binaries.yml", id);
    expect(j.outputs.built).toBe("${{ steps.upload.outcome == 'success' }}");
    expect(j["continue-on-error"]).toBeUndefined();
    const upload = j.steps.findIndex((s) => s.id === "upload");
    const compare = j.steps.findIndex((s) => s.run === `./compare-checksums.sh ${id}`);
    expect(j.steps[upload].uses).toMatch(/^actions\/upload-artifact@/);
    expect(j.steps[upload].with.name).toBe(`two42-mls-${id}`);
    expect(compare).toBeGreaterThan(upload);
    expect(j.steps[compare].if).toBeUndefined();
    expect(j.steps[compare]["continue-on-error"]).toBeUndefined();
  });

  it("starts for a push to main that changes any path either library is checked for", () => {
    const workflow = workflows["mobile-mls-binaries.yml"];
    const { env } = job("mobile-mls-binaries.yml", "changes").job.steps.find((s) => s.id === "diff");
    const checked = `${env.IOS_PATHS} ${env.ANDROID_PATHS} ${env.NOTICES_PATHS}`.split(" ");
    expect(checked).toContain("mobile/modules/two42-mls/ios/Frameworks/*");
    expect(checked).toContain("mobile/modules/two42-mls/android/src/main/jniLibs/*");
    // paths-changed.sh's "*" crosses folders; the filter needs "**" for that.
    const started = workflow.on.push.paths;
    const covered = (path) =>
      started.includes(path.replace(/\/\*$/, "/**")) ||
      (/\/build-(ios|android)\.sh$/.test(path) && started.includes("mobile/modules/two42-mls/build-*.sh"));
    expect(checked.filter((path) => !covered(path))).toEqual([]);
  });

  it("keeps the required checks' names", () => {
    expect(job("mobile-mls-binaries.yml", "test").job.name).toBe("MLS crate tests");
    expect(job("mobile-mls-binaries.yml", "android").job.name).toBe("MLS library for Android");
    expect(job("supabase.yml", "deno-test").job.name).toBe("Edge function unit tests");
  });

  it("still fails the crate tests on a stale license list", () => {
    const step = job("mobile-mls-binaries.yml", "test").job.steps.find((s) => s.name === "Rust notices are current");
    expect(step.run).toBe("node mobile/scripts/licenses/rust.js --check");
    expect(step.if).toBeUndefined();
  });

  it("fails the edge function job for everyone while the two versions differ", () => {
    const { steps } = job("supabase.yml", "deno-test").job;
    const names = steps.map((s) => s.name);
    const match = steps.find((s) => s.name === "Phone number library versions match");
    expect(match.if).toBeUndefined();
    expect(match.env.MATCH).toBe("${{ steps.phone.outputs.match }}");
    expect(match.run).toMatch(/^if \[ "\$MATCH" != true \]; then\n(?:.*\n)*? *exit 1\nfi\n?$/);
    // After the upload, so a Renovate head stays red until the bot's commit.
    expect(names.indexOf(match.name)).toBeGreaterThan(names.indexOf("Upload the moved phone number files for the Renovate branch"));
    expect(names.indexOf(match.name)).toBeLessThan(names.indexOf("Type-check shared edge function modules"));
  });

  it("moves the edge functions only on a Renovate pull request, and unfreezes Deno nowhere else", () => {
    const { steps } = job("supabase.yml", "deno-test").job;
    const fix = steps.find((s) => s.id === "phone-fix");
    expect(fix.if).toBe("env.RENOVATE_PR == 'true' && steps.phone.outputs.match == 'false'");
    expect(job("supabase.yml", "deno-test").job.env.RENOVATE_PR.replace(/\s+/g, " ").trim()).toBe(
      "${{ github.event_name == 'pull_request'" +
        " && github.event.pull_request.user.login == 'renovate[bot]'" +
        " && github.event.pull_request.head.repo.full_name == github.repository }}",
    );
    for (const step of steps) {
      if (step !== fix) expect(step.run ?? "").not.toContain("--frozen=false");
    }
  });

  it("uploads the moved phone number files only after they pass the version check", () => {
    const { steps } = job("supabase.yml", "deno-test").job;
    const lines = steps.find((s) => s.id === "phone-fix").run.split("\n").map((line) => line.trim());
    const check = lines.indexOf("node scripts/ci/phone-library-version.mjs --check");
    const deno = lines.flatMap((line, at) => (line.startsWith("deno ") ? [at] : []));
    const copies = lines.flatMap((line, at) => (line.startsWith("cp ") ? [at] : []));
    expect(deno).toHaveLength(3);
    expect(copies).toHaveLength(2);
    expect(check).toBeGreaterThan(Math.max(...deno));
    expect(check).toBeLessThan(Math.min(...copies));
    expect(check).toBeLessThan(lines.indexOf('echo "made=true" >> "$GITHUB_OUTPUT"'));
    expect(job("supabase.yml", "deno-test").job.outputs["phone-fix"]).toBe("${{ steps.phone-fix.outputs.made }}");
    const upload = steps.find((s) => s.name === "Upload the moved phone number files for the Renovate branch");
    expect(upload.if).toBe("steps.phone-fix.outputs.made == 'true'");
  });

  it("asks the library rule about the pull request's head commit, not the merge commit it checked out", () => {
    const { job: j } = job("mobile-mls-binaries.yml", "changes");
    expect(j.outputs.library).toBe("${{ steps.library.outputs.stale }}");
    const step = j.steps.find((s) => s.id === "library");
    expect(step.env.HEAD_SHA).toBe("${{ github.event.pull_request.head.sha }}");
    expect(step.run).toContain('author=$(git log -1 --format=%ae "$HEAD_SHA" || true)');
    expect(step.run).toContain('git diff --name-only --no-renames "$HEAD_SHA^" "$HEAD_SHA" >"$RUNNER_TEMP/head-paths"');
    expect(step.run).toContain(
      'mobile/scripts/library-stale.sh "$RUNNER_TEMP/changed-paths" "$author" "$RUNNER_TEMP/head-paths" "$BOT_EMAIL" >"$RUNNER_TEMP/library-stale"',
    );
    expect(step.run).toContain('echo "stale=$(sed -n 1p "$RUNNER_TEMP/library-stale")" >>"$GITHUB_OUTPUT"');
  });
});

describe("what Renovate is told", () => {
  it("knows the bot's commits by the address the workflow compares with", () => {
    const email = workflows["mobile-mls-binaries.yml"].env.BOT_EMAIL;
    expect(renovate).toContain(`"gitIgnoredAuthors": ["${email}"]`);
  });

  it("no longer holds the web libphonenumber-js update for a person", () => {
    const text = rule("Web libphonenumber-js in its own PR");
    expect(text).not.toContain("automerge");
    expect(text).not.toContain("for a person");
  });

  it("never merges a pull request that can get a library commit by itself", () => {
    const phone = rule("Phone app: one weekly PR for a person to merge");
    expect(phone).toContain('"matchFileNames": ["mobile/**"]');
    expect(phone).toContain('"automerge": false');
    const step = job("mobile-mls-binaries.yml", "changes").job.steps.find((s) => s.id === "library");
    for (const pattern of step.env.LIBRARY_PATHS.split(" ")) expect(pattern.startsWith("mobile/")).toBe(true);
    // No later rule turns it back on.
    expect(renovate).not.toMatch(/"automerge":\s*true/);
  });
});
