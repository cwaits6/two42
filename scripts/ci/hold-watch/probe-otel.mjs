#!/usr/bin/env node
// The OpenTelemetry hold's probe: does a production build with the newest
// family list its runtime packages in the instrumentation entry's trace file?
// The newer family left them out, and the deployed function failed on every
// request. This installs and builds versions newer than the project uses, so
// its job has read access and no secret; run.mjs reads the result in the job
// that opens issues.
//
// It builds the committed versions first. A build that is broken for another
// reason then fails the run, instead of reading as "the hold stays" each week.
//
// Usage: node scripts/ci/hold-watch/probe-otel.mjs [--selected]
//   --selected   only print `watch=true|false`: whether this run covers the hold

import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, rmSync } from "node:fs";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { OTEL_PACKAGES } from "./holds.mjs";
import { isWatched } from "./probe-npm.mjs";
import { readPackument } from "./run.mjs";
import { parseVersion } from "./versions.mjs";

const HOLD_ID = "otel-3-guard";
const TRACE_FILE = ".next/server/instrumentation.js.nft.json";
const AUTO_INSTRUMENTATIONS = "node_modules/@opentelemetry/auto-instrumentations-node/package.json";

/**
 * The packages the trace must list, and the ones it leaves out. The list is
 * `forwarded-parse` and every dependency of auto-instrumentations-node as
 * installed, less the held packages. A package is listed when the trace
 * names a file inside its folder.
 */
export function traceVerdict(trace, autoInstrumentationsPackageJson) {
  if (!Array.isArray(trace?.files)) throw new Error("The trace file lists no files.");
  const dependencies = Object.keys(autoInstrumentationsPackageJson?.dependencies ?? {});
  if (dependencies.length === 0) {
    throw new Error("@opentelemetry/auto-instrumentations-node lists no dependencies.");
  }
  const expected = ["forwarded-parse", ...dependencies.filter((name) => !OTEL_PACKAGES.includes(name))].sort();
  const missing = expected.filter(
    (name) => !trace.files.some((file) => String(file).includes(`node_modules/${name}/`)),
  );
  return { expected, missing };
}

// npm's codes for a registry it could not read, which say nothing about the family.
const TRANSPORT_ERROR =
  /npm (?:error|ERR!) code (E[45]\d\d|ETIMEDOUT|ECONNRESET|ECONNREFUSED|ECONNABORTED|ENOTFOUND|EAI_AGAIN|ENETUNREACH|EIDLETIMEOUT|ERR_SOCKET_TIMEOUT)\b/;

/**
 * The probe, over the commands and files it needs:
 * `run(command, args)` returns `{ status, output }`; `readJson(path)` returns
 * the parsed file or null when it is not there; `clean()` removes the last
 * build's output; `summary(text)` adds to the run summary.
 */
export async function probeOtel({ fetch, run, readJson, clean, summary = () => {}, log = () => {} }) {
  const readTrace = (label) => {
    const trace = readJson(TRACE_FILE);
    if (!trace) throw new Error(`The ${label} build passed and wrote no ${TRACE_FILE}.`);
    return traceVerdict(trace, readJson(AUTO_INSTRUMENTATIONS));
  };
  const tail = (output) => output.trimEnd().split("\n").slice(-40).join("\n");

  clean();
  const control = run("npx", ["next", "build"]);
  if (control.status !== 0) {
    log(control.output);
    throw new Error("The build of the committed versions failed, so the probe says nothing about OpenTelemetry.");
  }
  const before = readTrace("control");
  if (before.missing.length) {
    throw new Error(`The build of the committed versions already leaves out ${before.missing.join(", ")}.`);
  }
  log(`Control build: the trace lists all ${before.expected.length} packages.`);

  const versions = {};
  for (const name of [...OTEL_PACKAGES].sort()) {
    const latest = (await readPackument(fetch, name))?.["dist-tags"]?.latest;
    if (!/^\d+\.\d+\.\d+$/.test(String(latest)) || !parseVersion(latest)) {
      throw new Error(`The registry reply for ${name} names no stable latest version.`);
    }
    versions[name] = latest;
    log(`${name} ${latest}`);
  }
  const stays = (reason, title, output) => {
    summary(`### ${title}\n\nThe OpenTelemetry hold stays.\n\n\`\`\`\n${tail(output)}\n\`\`\`\n`);
    log(output);
    return { status: "stands", versions, missing: [], reason };
  };

  const specs = Object.entries(versions).map(([name, version]) => `${name}@${version}`);
  const install = run("npm", ["install", "--no-audit", "--no-fund", ...specs]);
  if (install.status !== 0) {
    const transport = TRANSPORT_ERROR.exec(install.output);
    if (transport) {
      log(install.output);
      throw new Error(`The install of the newest OpenTelemetry family could not read the registry (${transport[1]}).`);
    }
    return stays("install-failed", "The install of the newest OpenTelemetry family failed", install.output);
  }
  clean();
  const build = run("npx", ["next", "build"]);
  if (build.status !== 0) {
    return stays("build-failed", "The build with the newest OpenTelemetry family failed", build.output);
  }
  const after = readTrace("test");
  if (after.missing.length) {
    const list = after.missing.map((name) => `- \`${name}\``).join("\n");
    summary(`### The trace leaves packages out\n\nThe OpenTelemetry hold stays. Missing from \`${TRACE_FILE}\`:\n\n${list}\n`);
    return { status: "stands", versions, missing: after.missing, reason: "not-traced" };
  }
  log(`Test build: the trace lists all ${after.expected.length} packages.`);
  return { status: "gone", versions, missing: [], reason: "traced" };
}

/**
 * The command. Returns the exit code: 1 when the probe could not give a
 * result. `output(line)` writes a line to the step's outputs; the rest is
 * what probeOtel() takes.
 */
export async function main({ args, env, configText, output, log, err, holds, ...probe }) {
  try {
    if (args.includes("--selected")) {
      log(`watch=${isWatched(HOLD_ID, env.HOLD, configText, holds)}`);
      return 0;
    }
    const result = await probeOtel({ ...probe, log });
    output(`result=${JSON.stringify(result)}`);
    log(`result=${JSON.stringify(result)}`);
    return 0;
  } catch (error) {
    err(`${error.message}\n`);
    return 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  const log = (line) => process.stdout.write(`${line}\n`);
  const at = (path) => `${root}${path}`;
  process.exitCode = await main({
    args: process.argv.slice(2),
    env: process.env,
    configText: readFileSync(at("renovate.json5"), "utf8"),
    fetch: globalThis.fetch,
    run: (command, args) => {
      log(`$ ${command} ${args.join(" ")}`);
      const done = spawnSync(command, args, { cwd: root, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
      if (done.error) throw done.error;
      return { status: done.status ?? 1, output: `${done.stdout ?? ""}${done.stderr ?? ""}` };
    },
    readJson: (path) => (existsSync(at(path)) ? JSON.parse(readFileSync(at(path), "utf8")) : null),
    clean: () => rmSync(at(".next"), { recursive: true, force: true }),
    summary: (text) => {
      if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
    },
    output: (line) => {
      if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${line}\n`);
    },
    log,
    err: (text) => process.stderr.write(text),
  });
}
