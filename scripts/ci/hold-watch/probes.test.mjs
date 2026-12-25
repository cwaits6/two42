import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { HOLDS, OTEL_PACKAGES } from "./fixtures/holds.mjs";
import { isWatched, main as npmMain, probeNpm } from "./probe-npm.mjs";
import { main as otelMain, probeOtel, traceVerdict } from "./probe-otel.mjs";
import { otelTrace, npmProbe } from "./verdicts.mjs";

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8"));
const configText = readFileSync(new URL("./fixtures/renovate.json5", import.meta.url), "utf8");

const trace = fixture("instrumentation.nft.json");
const autoInstrumentations = fixture("auto-instrumentations-node.package.json");
const without = (name) => ({ ...trace, files: trace.files.filter((file) => !file.includes(`node_modules/${name}/`)) });

const reply = (body, ok = true) => ({ ok, status: ok ? 200 : 503, json: async () => body, text: async () => JSON.stringify(body) });
const packument = (...versions) => ({
  "dist-tags": { latest: versions.at(-1) },
  versions: Object.fromEntries(versions.map((version) => [version, {}])),
});

describe("which runs cover a probe's hold", () => {
  it("covers it for all holds or its own id, and not for another hold", () => {
    expect(isWatched("otel-3-guard", "", configText, HOLDS)).toBe(true);
    expect(isWatched("otel-3-guard", "all", configText, HOLDS)).toBe(true);
    expect(isWatched("otel-3-guard", "otel-3-guard", configText, HOLDS)).toBe(true);
    expect(isWatched("otel-3-guard", "npm-12-guard", configText, HOLDS)).toBe(false);
  });

  it("does not cover a hold that is gone from renovate.json5", () => {
    const gone = configText.replace('"constraints": { "npm": "^11" },', "").replace('"matchPackageNames": ["npm"]', '"matchPackageNames": ["other"]');
    expect(isWatched("npm-12-guard", "all", gone, HOLDS)).toBe(false);
    expect(isWatched("otel-3-guard", "all", gone, HOLDS)).toBe(true);
  });
});

describe("the trace verdict", () => {
  it("is met by the build in use today: 48 names, none missing", () => {
    const { expected, missing } = traceVerdict(trace, autoInstrumentations);
    expect(expected).toHaveLength(48);
    expect(expected).toContain("forwarded-parse");
    expect(missing).toEqual([]);
  });

  it("leaves the five held packages off the list", () => {
    const { expected } = traceVerdict(trace, autoInstrumentations);
    for (const name of OTEL_PACKAGES) expect(expected).not.toContain(name);
    expect(Object.keys(autoInstrumentations.dependencies)).toContain("@opentelemetry/sdk-node");
    let bare = trace;
    for (const name of OTEL_PACKAGES) bare = { ...bare, files: bare.files.filter((file) => !file.includes(`node_modules/${name}/`)) };
    expect(traceVerdict(bare, autoInstrumentations).missing).toEqual([]);
  });

  it("names forwarded-parse when the trace leaves it out", () => {
    expect(traceVerdict(without("forwarded-parse"), autoInstrumentations).missing).toEqual(["forwarded-parse"]);
  });

  it("names an instrumentation the trace leaves out", () => {
    const name = "@opentelemetry/instrumentation-http";
    expect(traceVerdict(without(name), autoInstrumentations).missing).toEqual([name]);
  });

  it("does not take a longer package name for a shorter one", () => {
    const only = { files: ["../../node_modules/@opentelemetry/instrumentation-http2/package.json"] };
    expect(traceVerdict(only, autoInstrumentations).missing).toContain("@opentelemetry/instrumentation-http");
  });

  it("reads the list from the package as installed in the test build", () => {
    const newer = { dependencies: { ...autoInstrumentations.dependencies, "@opentelemetry/instrumentation-new": "^1.0.0" } };
    expect(traceVerdict(trace, newer).missing).toEqual(["@opentelemetry/instrumentation-new"]);
  });

  it("fails on a trace with no file list or a package with no dependencies", () => {
    expect(() => traceVerdict({}, autoInstrumentations)).toThrow(/lists no files/);
    expect(() => traceVerdict(trace, {})).toThrow(/lists no dependencies/);
  });
});

describe("the OpenTelemetry probe", () => {
  const LATEST = {
    "@opentelemetry/api": "1.10.0",
    "@opentelemetry/auto-instrumentations-node": "0.85.0",
    "@opentelemetry/exporter-trace-otlp-http": "0.303.0",
    "@opentelemetry/resources": "3.2.0",
    "@opentelemetry/sdk-node": "0.303.0",
  };
  const registry = async (url) => {
    const name = decodeURIComponent(url.slice("https://registry.npmjs.org/".length));
    return name in LATEST ? reply(packument(LATEST[name])) : reply({}, false);
  };

  /**
   * A stand-in for the commands and files. `results` gives the exit status
   * of each command in order; `traces` the trace file each passing build
   * writes, or null when it writes none. A file stays until `clean()`.
   */
  function standIn({ results = [0, 0, 0], traces = [trace, trace], fetch = registry } = {}) {
    const steps = [];
    const summaries = [];
    let built = -1;
    let onDisk = null;
    const options = {
      fetch: async (url, init) => {
        steps.push(`fetch ${url}`);
        return fetch(url, init);
      },
      run: (command, args) => {
        const line = `${command} ${args.join(" ")}`;
        steps.push(line);
        const status = results.shift();
        if (line === "npx next build" && status === 0) {
          built++;
          if (traces[built]) onDisk = traces[built];
        }
        return { status, output: status === 0 ? "ok" : `first line\nError: ${line} broke` };
      },
      readJson: (path) => {
        steps.push(`read ${path}`);
        if (path.endsWith("package.json")) return autoInstrumentations;
        return onDisk;
      },
      clean: () => {
        steps.push("clean");
        onDisk = null;
      },
      summary: (text) => summaries.push(text),
    };
    return { options, steps, summaries };
  }

  it("builds the committed versions, installs the newest of all five, builds again and reads the trace", async () => {
    const { options, steps } = standIn();
    const result = await probeOtel(options);
    expect(result).toEqual({ status: "gone", versions: LATEST, missing: [], reason: "traced" });
    const commands = steps.filter((step) => /^(npx|npm|clean)/.test(step));
    expect(commands).toEqual([
      "clean",
      "npx next build",
      "npm install --no-audit --no-fund " + Object.entries(LATEST).map(([name, version]) => `${name}@${version}`).join(" "),
      "clean",
      "npx next build",
    ]);
    const lastBuild = steps.lastIndexOf("npx next build");
    expect(steps.slice(lastBuild + 1)).toEqual([
      "read .next/server/instrumentation.js.nft.json",
      "read node_modules/@opentelemetry/auto-instrumentations-node/package.json",
    ]);
    expect(steps.filter((step) => step.startsWith("fetch "))).toHaveLength(5);
  });

  it("gives a result the issue job accepts", async () => {
    const gone = await probeOtel(standIn().options);
    expect(otelTrace(JSON.stringify(gone)).status).toBe("gone");
    const stands = await probeOtel(standIn({ traces: [trace, without("forwarded-parse")] }).options);
    expect(otelTrace(JSON.stringify(stands)).status).toBe("stands");
    const failed = await probeOtel(standIn({ results: [0, 1] }).options);
    expect(otelTrace(JSON.stringify(failed)).status).toBe("stands");
  });

  it("the hold stays when the test build's trace leaves a package out, and the summary names it", async () => {
    const { options, summaries } = standIn({ traces: [trace, without("forwarded-parse")] });
    const result = await probeOtel(options);
    expect(result).toMatchObject({ status: "stands", missing: ["forwarded-parse"], reason: "not-traced" });
    expect(summaries.join("")).toContain("`forwarded-parse`");
  });

  it("the hold stays when the install fails, and the summary shows the error", async () => {
    const { options, steps, summaries } = standIn({ results: [0, 1] });
    const result = await probeOtel(options);
    expect(result).toMatchObject({ status: "stands", reason: "install-failed", versions: LATEST });
    expect(summaries.join("")).toContain("Error: npm install");
    expect(steps.filter((step) => step === "npx next build")).toHaveLength(1);
  });

  it("fails when the install cannot read the registry", async () => {
    for (const code of ["ETIMEDOUT", "E503", "ENOTFOUND"]) {
      const { options } = standIn({ results: [0, 1] });
      const run = options.run;
      options.run = (...command) => {
        const done = run(...command);
        return done.status ? { ...done, output: `npm error code ${code}` } : done;
      };
      await expect(probeOtel(options), code).rejects.toThrow(new RegExp(`could not read the registry \\(${code}\\)`));
    }
  });

  it("the hold stays when the build with the newest family fails, and the summary shows the error", async () => {
    const { options, summaries } = standIn({ results: [0, 0, 1] });
    const result = await probeOtel(options);
    expect(result).toMatchObject({ status: "stands", reason: "build-failed" });
    expect(summaries.join("")).toContain("Error: npx next build broke");
    expect(summaries.join("")).toContain("The OpenTelemetry hold stays.");
  });

  it("fails when the registry cannot be read", async () => {
    const down = async () => reply({}, false);
    await expect(probeOtel(standIn({ fetch: down }).options)).rejects.toThrow(/answered 503/);
    const prerelease = async () => reply(packument("4.0.0-rc.1"));
    await expect(probeOtel(standIn({ fetch: prerelease }).options)).rejects.toThrow(/names no stable latest/);
  });

  it("fails when the control build passes and the trace file is not there", async () => {
    await expect(probeOtel(standIn({ traces: [null, trace] }).options)).rejects.toThrow(/control build passed and wrote no/);
  });

  it("does not read the control build's trace as the test build's", async () => {
    // The test build writes no trace, so the only file it could read is the control build's.
    await expect(probeOtel(standIn({ traces: [trace, null] }).options)).rejects.toThrow(/test build passed and wrote no/);
  });

  it("fails when the build of the committed versions fails or already leaves a package out", async () => {
    await expect(probeOtel(standIn({ results: [1] }).options)).rejects.toThrow(/committed versions failed/);
    const broken = standIn({ traces: [without("forwarded-parse"), trace] });
    await expect(probeOtel(broken.options)).rejects.toThrow(/already leaves out forwarded-parse/);
  });

  describe("the command's exit code", () => {
    const command = async (given = {}, args = [], env = {}) => {
      const { options } = standIn(given);
      const outputs = [];
      const lines = [];
      const errors = [];
      const code = await otelMain({
        ...options,
        args,
        env,
        configText,
        holds: HOLDS,
        output: (line) => outputs.push(line),
        log: (line) => lines.push(line),
        err: (text) => errors.push(text),
      });
      return { code, outputs, lines, err: errors.join("") };
    };

    it("is 0 with the result as the step's output, whether the hold stays or goes", async () => {
      const gone = await command();
      expect(gone.code).toBe(0);
      expect(gone.outputs).toHaveLength(1);
      expect(otelTrace(gone.outputs[0].replace(/^result=/, "")).status).toBe("gone");
      const stays = await command({ results: [0, 0, 1] });
      expect(stays.code).toBe(0);
      expect(otelTrace(stays.outputs[0].replace(/^result=/, "")).status).toBe("stands");
    });

    it("is 1 with no output when the probe cannot give a result", async () => {
      const { code, outputs, err } = await command({ results: [1] });
      expect(code).toBe(1);
      expect(outputs).toEqual([]);
      expect(err).toContain("committed versions failed");
    });

    it("--selected prints whether the run covers the hold, and is 1 for a hold that does not exist", async () => {
      expect(await command({}, ["--selected"], { HOLD: "otel-3-guard" })).toMatchObject({ code: 0, lines: ["watch=true"], outputs: [] });
      expect(await command({}, ["--selected"], { HOLD: "npm-12-guard" })).toMatchObject({ code: 0, lines: ["watch=false"] });
      expect((await command({}, ["--selected"], { HOLD: "no-such-guard" })).code).toBe(1);
    });
  });
});

describe("the npm probe", () => {
  const heldRange = HOLDS.find((hold) => hold.id === "npm-12-guard").rules[0].allowedVersions;
  const registry = (...versions) => async () => reply(packument(...versions));
  const installer = (status, output = "") => {
    const ran = [];
    return { ran, install: (version) => (ran.push(version), { status, output }) };
  };

  it("runs the install with the newest stable npm outside the held range", async () => {
    const { ran, install } = installer(0);
    const result = await probeNpm({ fetch: registry("11.21.3", "12.2.2", "12.2.3", "13.0.0-pre.1"), heldRange, install });
    expect(ran).toEqual(["12.2.3"]);
    expect(result).toEqual({ status: "gone", version: "12.2.3" });
    expect(npmProbe(JSON.stringify(result)).status).toBe("gone");
  });

  it("the hold stays while the install fails with EALLOWREMOTE", async () => {
    const { install } = installer(1, "npm error code EALLOWREMOTE");
    const result = await probeNpm({ fetch: registry("11.21.3", "12.2.3"), heldRange, install });
    expect(result).toEqual({ status: "stands", version: "12.2.3" });
  });

  it("fails when the install fails for another reason", async () => {
    const { install } = installer(1, "npm error code ENOTFOUND");
    await expect(probeNpm({ fetch: registry("12.2.3"), heldRange, install })).rejects.toThrow(/another reason/);
  });

  it("runs nothing while no npm is outside the held range", async () => {
    const { ran, install } = installer(0);
    const result = await probeNpm({ fetch: registry("11.20.0", "11.21.3"), heldRange, install });
    expect(ran).toEqual([]);
    expect(result).toEqual({ status: "stands", version: "11.21.3" });
  });

  it("fails when the registry cannot be read", async () => {
    const { install } = installer(0);
    await expect(probeNpm({ fetch: async () => reply({}, false), heldRange, install })).rejects.toThrow(/answered 503/);
    await expect(probeNpm({ fetch: async () => reply({}), heldRange, install })).rejects.toThrow(/lists no stable version/);
  });

  describe("the command's exit code", () => {
    const command = async ({ fetch = registry("11.21.3", "12.2.3"), status = 0, output = "", args = [], env = {} } = {}) => {
      const outputs = [];
      const lines = [];
      const errors = [];
      const code = await npmMain({
        args,
        env,
        configText,
        holds: HOLDS,
        fetch,
        install: installer(status, output).install,
        output: (line) => outputs.push(line),
        log: (line) => lines.push(line),
        err: (text) => errors.push(text),
      });
      return { code, outputs, lines, err: errors.join("") };
    };

    it("is 0 with the result as the step's output, whether the hold stays or goes", async () => {
      expect(await command()).toMatchObject({ code: 0, outputs: ['result={"status":"gone","version":"12.2.3"}'] });
      const stays = await command({ status: 1, output: "npm error code EALLOWREMOTE" });
      expect(stays).toMatchObject({ code: 0, outputs: ['result={"status":"stands","version":"12.2.3"}'] });
    });

    it("is 1 with no output when the probe cannot give a result", async () => {
      const down = await command({ fetch: async () => reply({}, false) });
      expect(down).toMatchObject({ code: 1, outputs: [] });
      expect(down.err).toContain("answered 503");
      const other = await command({ status: 1, output: "npm error code ENOTFOUND" });
      expect(other).toMatchObject({ code: 1, outputs: [] });
    });

    it("--selected prints whether the run covers the hold, and is 1 for a hold that does not exist", async () => {
      expect(await command({ args: ["--selected"], env: { HOLD: "all" } })).toMatchObject({ code: 0, lines: ["watch=true"], outputs: [] });
      expect(await command({ args: ["--selected"], env: { HOLD: "otel-3-guard" } })).toMatchObject({ code: 0, lines: ["watch=false"] });
      expect((await command({ args: ["--selected"], env: { HOLD: "no-such-guard" } })).code).toBe(1);
    });
  });
});
