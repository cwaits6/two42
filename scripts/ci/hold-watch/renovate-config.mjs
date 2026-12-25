// Reads renovate.json5 for the hold watchers and for the check that every
// hold has one. A hold is a package rule with `allowedVersions`, or a key of
// `constraints`. The file is read as JSON with `//` and `/* */` comments and
// trailing commas; any other JSON5 form fails the read.

import { WATCH_SCRIPT, WORKFLOW_PATH } from "./holds.mjs";

/**
 * The text with comments and trailing commas blanked out, every other
 * character left in place so offsets and line numbers still match the file.
 */
function blankComments(text) {
  const out = text.split("");
  const blank = (from, to) => {
    for (let i = from; i < to; i++) if (out[i] !== "\n") out[i] = " ";
  };
  let lastComma = -1;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '"') {
      const start = i;
      i++;
      while (i < text.length && text[i] !== '"') i += text[i] === "\\" ? 2 : 1;
      if (i >= text.length) throw new Error(`renovate.json5: the string at offset ${start} never ends.`);
      lastComma = -1;
    } else if (char === "/" && text[i + 1] === "/") {
      const end = text.indexOf("\n", i);
      const stop = end === -1 ? text.length : end;
      blank(i, stop);
      i = stop - 1;
    } else if (char === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      if (end === -1) throw new Error("renovate.json5: a block comment never ends.");
      blank(i, end + 2);
      i = end + 1;
    } else if (char === ",") {
      lastComma = i;
    } else if (char === "}" || char === "]") {
      if (lastComma !== -1) out[lastComma] = " ";
      lastComma = -1;
    } else if (!/\s/.test(char)) {
      lastComma = -1;
    }
  }
  return out.join("");
}

/** The offsets of each top-level key with its value, and of each `packageRules` entry. */
function locate(json) {
  const keys = {};
  const rules = [];
  let depth = 0;
  let key = null;
  let keyStart = -1;
  let ruleStart = -1;
  let lastSolid = -1;
  const closeKey = () => {
    if (key !== null) keys[key] = { start: keyStart, end: lastSolid };
    key = null;
  };
  for (let i = 0; i < json.length; i++) {
    const char = json[i];
    if (char === '"') {
      const start = i;
      i++;
      while (json[i] !== '"') i += json[i] === "\\" ? 2 : 1;
      if (depth === 1 && key === null) {
        key = JSON.parse(json.slice(start, i + 1));
        keyStart = start;
      }
    } else if (char === "{" || char === "[") {
      depth++;
      if (depth === 3 && key === "packageRules" && char === "{") ruleStart = i;
    } else if (char === "}" || char === "]") {
      if (depth === 3 && key === "packageRules" && char === "}") rules.push({ start: ruleStart, end: i });
      if (depth === 1) closeKey();
      depth--;
    } else if (char === "," && depth === 1) {
      closeKey();
      continue;
    }
    if (!/\s/.test(char)) lastSolid = i;
  }
  return { keys, rules };
}

/** The `//` comment lines directly above a line, joined; a blank line ends the block. */
function commentAbove(lines, startLine) {
  const block = [];
  for (let i = startLine - 2; i >= 0; i--) {
    const line = lines[i].trim();
    if (!line.startsWith("//")) break;
    block.unshift(line.replace(/^\/\/\s?/, ""));
  }
  return block.join("\n");
}

/**
 * Parses renovate.json5. Returns the config, with the lines and the comment
 * block of each package rule and of each top-level key.
 */
export function parseRenovateConfig(text) {
  const json = blankComments(text);
  let config;
  try {
    config = JSON.parse(json);
  } catch (error) {
    throw new Error(`renovate.json5 does not parse: ${error.message}`);
  }
  if (!config || typeof config !== "object" || Array.isArray(config)) {
    throw new Error("renovate.json5 is not an object.");
  }
  const lines = text.split("\n");
  const lineOf = (offset) => json.slice(0, offset).split("\n").length;
  const span = ({ start, end }) => {
    const startLine = lineOf(start);
    return { startLine, endLine: lineOf(end), comment: commentAbove(lines, startLine) };
  };
  const found = locate(json);
  const packageRules = config.packageRules ?? [];
  if (!Array.isArray(packageRules) || found.rules.length !== packageRules.length) {
    throw new Error("renovate.json5: could not find the lines of every package rule.");
  }
  return {
    config,
    rules: packageRules.map((rule, index) => ({ rule, ...span(found.rules[index]) })),
    keys: Object.fromEntries(Object.entries(found.keys).map(([key, at]) => [key, span(at)])),
  };
}

const sorted = (list) => [...(list ?? [])].map(String).sort();
const same = (a, b) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));

function describe(found) {
  if (found.type === "constraint") return `constraints.${found.name}: "${found.range}"`;
  const names = found.packages.length ? found.packages.join(", ") : "a rule with no matchPackageNames";
  const what = found.description ? ` ("${found.description}")` : "";
  return `${names}${what}, allowedVersions "${found.range}"`;
}

/** Every hold in the config: each enabled rule with `allowedVersions`, each key of `constraints`. */
export function findHolds(parsed) {
  const holds = [];
  for (const [name, range] of Object.entries(parsed.config.constraints ?? {})) {
    const at = parsed.keys.constraints;
    holds.push({ type: "constraint", name, range: String(range), ...at });
  }
  for (const { rule, startLine, endLine, comment } of parsed.rules) {
    if (rule?.allowedVersions === undefined || rule.enabled === false) continue;
    holds.push({
      type: "rule",
      packages: sorted(rule.matchPackageNames),
      managers: sorted(rule.matchManagers),
      range: String(rule.allowedVersions),
      description: typeof rule.description === "string" ? rule.description : "",
      startLine,
      endLine,
      comment,
    });
  }
  return holds;
}

/** The parts of a listed hold, each as `{ type, … , range }` in the shape `findHolds` gives. */
function partsOf(hold) {
  return [
    ...Object.entries(hold.constraints ?? {}).map(([name, range]) => ({ type: "constraint", name, range })),
    ...hold.rules.map((rule) => ({
      type: "rule",
      packages: sorted(rule.packages),
      managers: sorted(rule.managers),
      range: rule.allowedVersions,
    })),
  ];
}

function sameTarget(part, found) {
  if (part.type !== found.type) return false;
  if (part.type === "constraint") return part.name === found.name;
  return same(part.packages, found.packages) && same(part.managers, found.managers);
}

/**
 * The listed holds that are still in the config, by id, each with the config
 * lines of its parts. A hold with none of its parts left is not in the map.
 */
export function presentHolds(parsed, holds) {
  const inConfig = findHolds(parsed);
  const present = new Map();
  for (const hold of holds) {
    const parts = partsOf(hold)
      .map((part) => inConfig.find((found) => sameTarget(part, found)))
      .filter(Boolean);
    if (parts.length) present.set(hold.id, { parts, expected: partsOf(hold).length });
  }
  return present;
}

/**
 * What is wrong between the config and the list of watched holds: a hold with
 * no watcher, a watcher on another range, a hold with only some of its rules
 * left, or a hold whose comment does not name its watcher. A listed hold that
 * is gone from the config is not a problem.
 */
export function checkHolds(parsed, holds) {
  const problems = [];
  const listed = holds.flatMap((hold) => partsOf(hold).map((part) => ({ hold, part })));

  for (const found of findHolds(parsed)) {
    const match = listed.find(({ part }) => sameTarget(part, found));
    if (!match) {
      problems.push(
        `renovate.json5 holds back ${describe(found)}, and no watcher in ` +
          `scripts/ci/hold-watch/holds.mjs names that hold. Add one, or the hold is never lifted.`,
      );
    } else if (match.part.range !== found.range) {
      problems.push(
        `renovate.json5 holds back ${describe(found)}, but the ${match.hold.id} watcher in ` +
          `scripts/ci/hold-watch/holds.mjs still names the range "${match.part.range}".`,
      );
    }
  }

  for (const [id, { parts, expected }] of presentHolds(parsed, holds)) {
    if (parts.length !== expected) {
      problems.push(
        `renovate.json5 has ${parts.length} of the ${expected} rules of the ${id} hold. ` +
          `Remove the hold whole, or change its entry in scripts/ci/hold-watch/holds.mjs.`,
      );
    }
    const label = `${id}: watched by ${WORKFLOW_PATH}`;
    if (!parts.some((part) => part.comment.includes(label))) {
      problems.push(`renovate.json5: the comment above the ${id} hold must say "${label}".`);
    }
  }
  return problems;
}

const steps = (job) => (Array.isArray(job?.steps) ? job.steps : []);
const stepText = (job) => JSON.stringify(job ?? {});

/**
 * What is wrong with the watcher workflow, parsed from YAML: a missing
 * trigger or job, a hold that cannot be run by hand, or a job with more
 * access than its work needs, or a probe result that never reaches the job
 * that reads it. The jobs that install or build a version newer than the
 * project uses get read access, no secret and no cache to save; one job
 * opens issues, and it runs only the watcher script.
 */
export function checkWorkflow(workflow, holds) {
  const problems = [];
  const fail = (message) => problems.push(`${WORKFLOW_PATH}: ${message}`);
  if (!workflow || typeof workflow !== "object") return [`${WORKFLOW_PATH} is missing or empty.`];

  // YAML 1.1 readers turn the key `on` into `true`.
  const on = workflow.on ?? workflow.true ?? {};
  const crons = (Array.isArray(on.schedule) ? on.schedule : []).map((entry) => String(entry?.cron ?? ""));
  if (!crons.some((cron) => /^\S+ \S+ \* \* 1$/.test(cron.trim()))) fail("no schedule runs it each Monday.");
  if (!on || !("workflow_dispatch" in on)) {
    fail("it cannot be started by hand (no workflow_dispatch).");
  } else {
    const options = on.workflow_dispatch?.inputs?.hold?.options ?? [];
    for (const id of ["all", ...holds.map((hold) => hold.id)]) {
      if (!options.includes(id)) fail(`the hold input does not offer "${id}".`);
    }
  }

  const jobs = workflow.jobs ?? {};
  const probes = [...new Set(holds.map((hold) => hold.watch.probe).filter(Boolean))];
  for (const probe of probes) {
    const job = jobs[probe.job];
    if (!job) {
      fail(`the ${probe.job} job is missing.`);
      continue;
    }
    if (JSON.stringify(job.permissions) !== JSON.stringify({ contents: "read" })) {
      fail(`the ${probe.job} job must have permissions of contents: read and nothing else.`);
    }
    if (/secrets\.|github\.token|GH_TOKEN|GITHUB_TOKEN/.test(stepText(job))) {
      fail(`the ${probe.job} job must not read a secret or a token.`);
    }
    const checkouts = steps(job).filter((step) => String(step.uses ?? "").startsWith("actions/checkout@"));
    if (!checkouts.length || checkouts.some((step) => step.with?.["persist-credentials"] !== false)) {
      fail(`the ${probe.job} job must check out with persist-credentials: false.`);
    }
    const probeStep = steps(job).find((step) => String(step.run ?? "").trim() === `node ${probe.script}`);
    if (!probeStep) {
      fail(`the ${probe.job} job does not run ${probe.script}.`);
    } else if (probeStep.id !== "probe" || job.outputs?.result !== "${{ steps.probe.outputs.result }}") {
      fail(`the ${probe.job} job must give the result of its probe step as outputs.result.`);
    }
    const select = steps(job).find((step) => step.id === "select");
    if (
      String(select?.run ?? "").trim() !== `node ${probe.script} --selected >> "$GITHUB_OUTPUT"` ||
      String(probeStep?.if ?? "").trim() !== "steps.select.outputs.watch == 'true'"
    ) {
      fail(`the ${probe.job} job must run its probe only when its select step says the hold is watched.`);
    }
    // A saved cache is restored by other jobs, so read access alone does not contain what this job installs.
    for (const step of steps(job)) {
      const uses = String(step.uses ?? "");
      if (step.with?.cache !== undefined || (/^actions\/cache\b/.test(uses) && !uses.startsWith("actions/cache/restore@"))) {
        fail(`the ${probe.job} job must not save a cache.`);
      }
    }
  }

  const writers = Object.entries(jobs).filter(([, job]) => job?.permissions?.issues === "write");
  if (writers.length !== 1 || writers[0][0] !== "open-issues") {
    fail("open-issues must be the one job with issues: write.");
  }
  const opener = jobs["open-issues"];
  if (opener) {
    const runs = steps(opener).filter((step) => step.run !== undefined);
    if (runs.length !== 1 || String(runs[0].run).trim() !== `node ${WATCH_SCRIPT}`) {
      fail(`the open-issues job must have one run step, "node ${WATCH_SCRIPT}".`);
    }
    for (const step of steps(opener)) {
      if (step.uses !== undefined && !/^actions\/(checkout|setup-node)@/.test(String(step.uses))) {
        fail(`the open-issues job must use only checkout and setup-node, not ${step.uses}.`);
      }
      if (step.with?.cache !== undefined) fail("the open-issues job must not restore a cache.");
    }
    const needs = [].concat(opener.needs ?? []);
    for (const probe of probes) {
      if (!needs.includes(probe.job)) fail(`the open-issues job must need ${probe.job}.`);
      if (runs[0]?.env?.[probe.env] !== `\${{ needs.${probe.job}.outputs.result }}`) {
        fail(`the open-issues job must pass ${probe.env} from the ${probe.job} job's outputs.result.`);
      }
    }
  }

  const grants = [["the workflow", workflow.permissions]];
  for (const [id, job] of Object.entries(jobs)) {
    if (!job?.permissions || typeof job.permissions !== "object") {
      fail(`the ${id} job must set its own permissions.`);
    }
    grants.push([`the ${id} job`, job?.permissions]);
  }
  for (const [who, permissions] of grants) {
    if (permissions === "write-all") fail(`${who} must not have write-all.`);
    for (const scope of ["contents", "pull-requests", "actions"]) {
      if (permissions?.[scope] === "write") fail(`${who} must not have ${scope}: write.`);
    }
  }
  if (/git\s+(push|commit)|gh\s+pr\b|create-pull-request/.test(stepText(jobs))) {
    fail("a watcher must not commit, push or open a pull request.");
  }
  return problems;
}
