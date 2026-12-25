// The check that every hold in renovate.json5 has a watcher. It reads the
// real config, the list of watched holds and the watcher workflow, so a pull
// request that adds a hold, drops a watcher or changes a held range without
// its watcher fails the unit tests. The cases that show what the check catches
// edit the frozen copies in fixtures/, so lifting a hold does not break them.

import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { HOLDS as REAL_HOLDS } from "./holds.mjs";
import { HOLDS, WORKFLOW_PATH } from "./fixtures/holds.mjs";
import { checkHolds, checkWorkflow, findHolds, parseRenovateConfig, presentHolds } from "./renovate-config.mjs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const configText = read("./fixtures/renovate.json5");
const workflowText = read("./fixtures/hold-watch.yml");
const config = () => parseRenovateConfig(configText);
const workflow = () => parse(workflowText);

/** The config with one edit made to its text; fails if the edit changed nothing. */
function edited(from, to) {
  const text = configText.replace(from, to);
  expect(text).not.toBe(configText);
  return parseRenovateConfig(text);
}

/** The config text without the package rule whose description starts with `start`. */
function withoutRule(start, text = configText) {
  const { startLine, endLine } = parseRenovateConfig(text).rules.find(({ rule }) =>
    String(rule.description).startsWith(start),
  );
  const lines = text.split("\n");
  lines.splice(startLine - 1, endLine - startLine + 1);
  return lines.join("\n");
}

describe("the real config and workflow", () => {
  it("have no problem as committed", () => {
    expect(checkHolds(parseRenovateConfig(read("../../../renovate.json5")), REAL_HOLDS)).toEqual([]);
    expect(checkWorkflow(parse(read(`../../../${WORKFLOW_PATH}`)), REAL_HOLDS)).toEqual([]);
  });
});

describe("renovate.json5 and its watchers", () => {
  it("has seven holds, each with a watcher", () => {
    const present = presentHolds(config(), HOLDS);
    expect([...present.keys()]).toEqual([
      "npm-12-guard",
      "fullcalendar-v7-guard",
      "node-runtime-guard",
      "eslint-10-guard",
      "typescript-7-guard",
      "otel-3-guard",
      "rusqlite-guard",
    ]);
    expect(HOLDS).toHaveLength(7);
  });

  it("counts rules that share one reason as one hold", () => {
    const present = presentHolds(config(), HOLDS);
    expect(present.get("otel-3-guard").parts).toHaveLength(4);
    expect(present.get("npm-12-guard").parts.map((part) => part.type)).toEqual(["constraint", "rule"]);
  });

  it("finds a hold by allowedVersions or a constraint, so the Expo rules are not holds", () => {
    const parsed = config();
    const found = findHolds(parsed);
    expect(found).toHaveLength(11);
    const disabled = parsed.rules.filter(({ rule }) => rule.enabled === false);
    expect(disabled).toHaveLength(2);
    for (const { rule } of disabled) expect(rule.allowedVersions).toBeUndefined();
    expect(found.flatMap((hold) => hold.packages ?? [])).not.toContain("react-native");
    expect(found.flatMap((hold) => hold.packages ?? [])).not.toContain("expo");
  });

  it("does not take a disabled rule with allowedVersions for a hold", () => {
    const parsed = edited(
      '"packageRules": [',
      '"packageRules": [\n    { "matchPackageNames": ["left-pad"], "allowedVersions": "<2", "enabled": false },',
    );
    expect(checkHolds(parsed, HOLDS)).toEqual([]);
  });

  it("reads each rule's lines and the comment above it", () => {
    const eslint = findHolds(config()).find((hold) => hold.packages?.[0] === "eslint");
    const lines = configText.split("\n");
    expect(lines[eslint.startLine - 1].trim()).toBe("{");
    expect(lines[eslint.endLine - 1].trim()).toBe("},");
    expect(lines.slice(eslint.startLine - 1, eslint.endLine).join("\n")).toContain('"allowedVersions": "<10.0.0"');
    expect(eslint.comment).toContain("eslint-10-guard: watched by .github/workflows/hold-watch.yml");
  });

  it("fails and names the hold when a rule holds a version back with no watcher", () => {
    const parsed = edited(
      '"packageRules": [',
      '"packageRules": [\n    { "description": "Keep left-pad on v1", "matchPackageNames": ["left-pad"], "allowedVersions": "<2" },',
    );
    const problems = checkHolds(parsed, HOLDS);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("left-pad");
    expect(problems[0]).toContain("Keep left-pad on v1");
    expect(problems[0]).toContain("no watcher");
  });

  it("fails on a new constraint with no watcher", () => {
    const problems = checkHolds(edited('{ "npm": "^11" }', '{ "npm": "^11", "pnpm": "^9" }'), HOLDS);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('constraints.pnpm: "^9"');
  });

  it("does not take the same package under another manager for a watched hold", () => {
    const problems = checkHolds(edited('"matchManagers": ["cargo"],\n', ""), HOLDS);
    expect(problems.some((problem) => problem.includes("rusqlite") && problem.includes("no watcher"))).toBe(true);
  });

  it("fails when a watcher is removed and its hold is left", () => {
    for (const hold of HOLDS) {
      const problems = checkHolds(config(), HOLDS.filter((entry) => entry !== hold));
      expect(problems.length, hold.id).toBeGreaterThan(0);
      expect(problems.join("\n"), hold.id).toContain("no watcher");
      expect(problems.join("\n"), hold.id).toContain(hold.rules[0].packages[0]);
    }
  });

  it("fails when a held range changes and its watcher still names the old range", () => {
    const problems = checkHolds(edited('"allowedVersions": "<10.0.0"', '"allowedVersions": "<11.0.0"'), HOLDS);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("eslint-10-guard");
    expect(problems[0]).toContain('"<11.0.0"');
    expect(problems[0]).toContain('"<10.0.0"');

    const constraint = checkHolds(edited('{ "npm": "^11" }', '{ "npm": "^12" }'), HOLDS);
    expect(constraint).toHaveLength(1);
    expect(constraint[0]).toContain("npm-12-guard");
  });

  it("fails when only some rules of a hold are left", () => {
    const parsed = parseRenovateConfig(withoutRule("Hold @opentelemetry/resources"));
    const problems = checkHolds(parsed, HOLDS);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("3 of the 4 rules of the otel-3-guard hold");
  });

  it("does not fail for a watcher whose hold is gone", () => {
    for (const start of ["Hold rusqlite", "Keep ESLint on v9", "Keep FullCalendar on v6"]) {
      const parsed = parseRenovateConfig(withoutRule(start));
      expect(checkHolds(parsed, HOLDS), start).toEqual([]);
      expect(presentHolds(parsed, HOLDS).size, start).toBe(6);
    }
    let text = configText.replace('"constraints": { "npm": "^11" },', "");
    text = withoutRule("Keep Renovate from raising its own npm constraint", text);
    expect(checkHolds(parseRenovateConfig(text), HOLDS)).toEqual([]);
    expect(presentHolds(parseRenovateConfig(text), HOLDS).has("npm-12-guard")).toBe(false);
  });

  it("fails when a hold's comment does not name its watcher", () => {
    for (const hold of HOLDS) {
      const problems = checkHolds(edited(`${hold.id}: watched by`, `${hold.id}: see`), HOLDS);
      expect(problems, hold.id).toEqual([
        `renovate.json5: the comment above the ${hold.id} hold must say "${hold.id}: watched by ${WORKFLOW_PATH}".`,
      ]);
    }
  });

  it("fails on a config it cannot read", () => {
    expect(() => parseRenovateConfig("{ packageRules: [] }")).toThrow(/does not parse/);
    expect(() => parseRenovateConfig('{ "a": 1 /* open')).toThrow(/never ends/);
  });

  it("keeps a // inside a string and drops trailing commas", () => {
    const parsed = parseRenovateConfig('{\n  "a": "https://x.test/a,}", // note\n  "packageRules": [\n    { "b": 1, },\n  ],\n}');
    expect(parsed.config).toEqual({ a: "https://x.test/a,}", packageRules: [{ b: 1 }] });
    expect(parsed.rules[0]).toMatchObject({ startLine: 4, endLine: 4 });
  });
});

describe("the watcher workflow", () => {
  const jobs = () => workflow().jobs;

  it("runs each Monday and by hand, for all holds or one", () => {
    const on = workflow().on;
    expect(on.schedule).toEqual([{ cron: "0 8 * * 1" }]);
    expect(on.workflow_dispatch.inputs.hold.options).toEqual(["all", ...HOLDS.map((hold) => hold.id)]);
  });

  it("fails when a trigger, a job or the watcher step is removed", () => {
    const cases = {
      "no schedule runs it each Monday": (w) => delete w.on.schedule,
      "cannot be started by hand": (w) => delete w.on.workflow_dispatch,
      'does not offer "rusqlite-guard"': (w) => w.on.workflow_dispatch.inputs.hold.options.pop(),
      "the probe-npm job is missing": (w) => delete w.jobs["probe-npm"],
      "the probe-otel job is missing": (w) => delete w.jobs["probe-otel"],
      "does not run scripts/ci/hold-watch/probe-otel.mjs": (w) => w.jobs["probe-otel"].steps.pop(),
      "open-issues must be the one job with issues: write": (w) => delete w.jobs["open-issues"],
      "must have one run step": (w) => w.jobs["open-issues"].steps.pop(),
      "must need probe-otel": (w) => (w.jobs["open-issues"].needs = ["probe-npm"]),
    };
    for (const [message, change] of Object.entries(cases)) {
      const changed = workflow();
      change(changed);
      expect(checkWorkflow(changed, HOLDS).join("\n"), message).toContain(message);
    }
  });

  it("gives the jobs that run newer code read access and no secret", () => {
    for (const id of ["probe-npm", "probe-otel"]) {
      const job = jobs()[id];
      expect(job.permissions, id).toEqual({ contents: "read" });
      expect(JSON.stringify(job), id).not.toMatch(/secrets\.|github\.token|GH_TOKEN|GITHUB_TOKEN/);
      const checkout = job.steps.find((step) => step.uses?.startsWith("actions/checkout@"));
      expect(checkout.with["persist-credentials"], id).toBe(false);
    }
    expect(workflow().permissions).toEqual({});
  });

  it("gives the jobs that run newer code no cache to save", () => {
    for (const id of ["probe-npm", "probe-otel"]) {
      for (const step of jobs()[id].steps) {
        expect(step.with?.cache, id).toBeUndefined();
        expect(String(step.uses ?? ""), id).not.toMatch(/^actions\/cache/);
      }
    }
  });

  it("fails when a job that runs newer code gets more", () => {
    const cases = {
      "contents: read and nothing else": (job) => (job.permissions = { contents: "read", issues: "write" }),
      "must not read a secret or a token": (job) => (job.steps[2].env.GH_TOKEN = "${{ secrets.GITHUB_TOKEN }}"),
      "persist-credentials: false": (job) => delete job.steps[0].with,
      "must not save a cache": (job) => (job.steps[1].with.cache = "npm"),
      "must not save a cache ": (job) => job.steps.splice(2, 0, { uses: "actions/cache@v5", with: { path: "~/.npm", key: "npm" } }),
      "must not save a cache  ": (job) => job.steps.push({ uses: "actions/cache/save@v5", with: { path: "~/.npm", key: "npm" } }),
    };
    for (const id of ["probe-npm", "probe-otel"]) {
      for (const [message, change] of Object.entries(cases)) {
        const changed = workflow();
        change(changed.jobs[id]);
        expect(checkWorkflow(changed, HOLDS).join("\n"), `${id}: ${message}`).toContain(message.trim());
      }
    }
    const restoreOnly = workflow();
    restoreOnly.jobs["probe-otel"].steps.splice(2, 0, { uses: "actions/cache/restore@v5", with: { path: "~/.npm", key: "npm" } });
    expect(checkWorkflow(restoreOnly, HOLDS)).toEqual([]);
  });

  it("hands each probe's result to the job that opens issues", () => {
    const env = jobs()["open-issues"].steps.at(-1).env;
    expect(env.NPM_PROBE).toBe("${{ needs.probe-npm.outputs.result }}");
    expect(env.OTEL_PROBE).toBe("${{ needs.probe-otel.outputs.result }}");
    for (const id of ["probe-npm", "probe-otel"]) {
      expect(jobs()[id].outputs, id).toEqual({ result: "${{ steps.probe.outputs.result }}" });
    }
  });

  it("fails when a probe's result no longer reaches the job that opens issues", () => {
    const probeStep = (job) => job.steps.find((step) => step.id === "probe");
    const selectStep = (job) => job.steps.find((step) => step.id === "select");
    for (const [id, name] of [["probe-npm", "NPM_PROBE"], ["probe-otel", "OTEL_PROBE"]]) {
      const cases = {
        [`the open-issues job must pass ${name} from the ${id} job's outputs.result`]: (w) => delete w.jobs["open-issues"].steps.at(-1).env[name],
        [`the open-issues job must pass ${name} from the ${id} job's outputs.result `]: (w) =>
          (w.jobs["open-issues"].steps.at(-1).env[name] = "${{ needs.probe-npm.result }}"),
        [`the ${id} job must give the result of its probe step as outputs.result`]: (w) => delete w.jobs[id].outputs,
        [`the ${id} job must give the result of its probe step as outputs.result `]: (w) => delete probeStep(w.jobs[id]).id,
        [`the ${id} job must give the result of its probe step as outputs.result  `]: (w) =>
          (w.jobs[id].outputs.result = "${{ steps.select.outputs.watch }}"),
        [`the ${id} job must run its probe only when its select step says the hold is watched`]: (w) => delete probeStep(w.jobs[id]).if,
        [`the ${id} job must run its probe only when its select step says the hold is watched `]: (w) =>
          (selectStep(w.jobs[id]).run = selectStep(w.jobs[id]).run.replace(' >> "$GITHUB_OUTPUT"', "")),
      };
      for (const [message, change] of Object.entries(cases)) {
        const changed = workflow();
        change(changed);
        expect(checkWorkflow(changed, HOLDS), message).toEqual([`${WORKFLOW_PATH}: ${message.trim()}.`]);
      }
    }
  });

  it("lets only open-issues write an issue, and it installs and runs nothing but the watcher script", () => {
    const writers = Object.entries(jobs()).filter(([, job]) => job.permissions?.issues === "write");
    expect(writers.map(([id]) => id)).toEqual(["open-issues"]);
    const job = jobs()["open-issues"];
    expect(job.steps.filter((step) => step.run).map((step) => step.run)).toEqual(["node scripts/ci/hold-watch/run.mjs"]);
    expect(job.steps.filter((step) => step.uses).map((step) => step.uses.split("@")[0])).toEqual([
      "actions/checkout",
      "actions/setup-node",
    ]);
    // The probe results reach the script through env, never inside the script text.
    expect(JSON.stringify(job.steps.map((step) => step.run))).not.toContain("${{");
  });

  it("fails when open-issues installs, runs or uses anything else", () => {
    const cases = {
      "must have one run step": (job) => job.steps.splice(2, 0, { run: "npm ci" }),
      "must use only checkout and setup-node": (job) => job.steps.push({ uses: "some/action@v1" }),
      "must not restore a cache": (job) => (job.steps[1].with.cache = "npm"),
    };
    for (const [message, change] of Object.entries(cases)) {
      const changed = workflow();
      change(changed.jobs["open-issues"]);
      expect(checkWorkflow(changed, HOLDS).join("\n"), message).toContain(message);
    }
    const inline = workflow();
    inline.jobs["open-issues"].steps.at(-1).run = "node scripts/ci/hold-watch/run.mjs '${{ needs.probe-npm.outputs.result }}'";
    expect(checkWorkflow(inline, HOLDS).join("\n")).toContain("must have one run step");
  });

  it("has no job that can change a file, push a commit or open a pull request", () => {
    for (const [id, job] of Object.entries(jobs())) {
      expect(job.permissions.contents, id).toBe("read");
      expect(job.permissions["pull-requests"], id).toBeUndefined();
    }
    expect(workflowText).not.toMatch(/git\s+(push|commit)|gh\s+pr\b|create-pull-request/);

    const changed = workflow();
    changed.jobs["probe-otel"].permissions = { contents: "write" };
    changed.jobs["open-issues"].permissions["pull-requests"] = "write";
    changed.jobs["probe-npm"].steps.push({ run: "git push origin HEAD" });
    const problems = checkWorkflow(changed, HOLDS).join("\n");
    expect(problems).toContain("the probe-otel job must not have contents: write");
    expect(problems).toContain("the open-issues job must not have pull-requests: write");
    expect(problems).toContain("must not commit, push or open a pull request");
  });

  it("keeps the code that runs with the issue token to Node and this folder", () => {
    const folder = new URL("./", import.meta.url);
    const files = readdirSync(folder).filter((name) => name.endsWith(".mjs") && !/\.test\.mjs$|^probe-/.test(name));
    expect(files.sort()).toEqual(["holds.mjs", "issues.mjs", "renovate-config.mjs", "run.mjs", "verdicts.mjs", "versions.mjs"]);
    for (const name of files) {
      const source = readFileSync(new URL(name, folder), "utf8");
      expect(source, name).not.toMatch(/\bimport\s*\(|\brequire\s*\(|child_process/);
      const imports = [...source.matchAll(/^\s*(?:import|export)\b[^;]*?\bfrom\s+["']([^"']+)["']/gm)].map((match) => match[1]);
      for (const from of imports) {
        expect(from.startsWith("node:") || /^\.\/[a-z-]+\.mjs$/.test(from), `${name} imports ${from}`).toBe(true);
        expect(from, name).not.toMatch(/^\.\/probe-/);
      }
    }
  });
});
