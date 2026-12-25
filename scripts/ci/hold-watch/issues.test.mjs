import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { HOLDS, OTEL_PACKAGES } from "./fixtures/holds.mjs";
import { decide, issueBody, issueTitle, markerFor, readMarker, watcherIssues } from "./issues.mjs";
import { parseRenovateConfig, presentHolds } from "./renovate-config.mjs";
import { main, runWatchers } from "./run.mjs";

const fixture = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
const root = new URL("../../../", import.meta.url);
const configText = readFileSync(new URL("./fixtures/renovate.json5", import.meta.url), "utf8");
const packageJson = JSON.parse(readFileSync(new URL("./fixtures/package.json", import.meta.url), "utf8"));
const present = presentHolds(parseRenovateConfig(configText), HOLDS);
const holdOf = (id) => HOLDS.find((hold) => hold.id === id);

const BOT = { login: "github-actions[bot]", type: "Bot" };
const otelVersions = Object.fromEntries(OTEL_PACKAGES.map((name) => [name, "3.2.0"]));

/** A "gone" verdict for each hold, as its watcher would give it. */
const VERDICTS = {
  "npm-12-guard": { status: "gone", versions: { npm: "12.3.0" } },
  "fullcalendar-v7-guard": {
    status: "gone",
    versions: { "@fullcalendar/core": "7.2.0", "@fullcalendar/luxon3": "7.0.1" },
  },
  "node-runtime-guard": { status: "gone", versions: { node: "28" } },
  "eslint-10-guard": {
    status: "gone",
    versions: { "eslint-plugin-react": "7.38.0" },
    range: "^9.7 || ^10",
    candidate: "10.17.0",
  },
  "typescript-7-guard": {
    status: "gone",
    versions: { "typescript-eslint": "8.80.0" },
    range: ">=4.8.4 <8.0.0",
    candidate: "7.1.2",
  },
  "otel-3-guard": { status: "gone", versions: otelVersions },
  "rusqlite-guard": {
    status: "gone",
    versions: { openmls_sqlite_storage: "0.4.0" },
    range: "^0.41",
    held: "<0.38.0",
  },
};
const REVIEW = { status: "review", date: "2027-04-01", heldMajor: 26 };

const bodyFor = (id, verdict = VERDICTS[id]) =>
  issueBody({ hold: holdOf(id), verdict, parts: present.get(id).parts, repo: "cwaits6/two42", sha: "abc123" });

/** An issue as GitHub's list returns it, opened by the workflow for a verdict. */
function botIssue(number, state, id, verdict = VERDICTS[id]) {
  return { number, state, user: BOT, body: bodyFor(id, verdict), title: issueTitle(holdOf(id), verdict) };
}

describe("what each issue says", () => {
  it.each(HOLDS.map((hold) => hold.id))("%s names the hold, the versions, the lines, the checks and the watcher", (id) => {
    const body = bodyFor(id);
    const verdict = VERDICTS[id];
    expect(body).toContain(`\`${id}\` hold`);
    for (const [name, version] of Object.entries(verdict.versions)) {
      expect(body).toContain(`- \`${name}\` ${version}`);
    }
    for (const { startLine, endLine } of present.get(id).parts) {
      expect(body).toContain(`https://github.com/cwaits6/two42/blob/abc123/renovate.json5#L${startLine}-L${endLine}`);
    }
    expect(body).toContain("## Check before the hold moves\n\n- ");
    const lines = body.split("\n\n");
    expect(lines.at(-2)).toBe(`_Opened automatically by the hold-watch workflow (${id} watcher)._`);
    expect(readMarker(body)).toEqual({ hold: id, kind: "version", versions: verdict.versions });
    expect(issueTitle(holdOf(id), verdict).length).toBeGreaterThan(20);
  });

  it("links every rule of a hold with several", () => {
    expect(bodyFor("otel-3-guard").match(/renovate\.json5#L/g)).toHaveLength(4);
    expect(bodyFor("npm-12-guard").match(/renovate\.json5#L/g)).toHaveLength(2);
  });

  it("the rusqlite issue says to move the crates together, names the README section and the old-store check", () => {
    const body = bodyFor("rusqlite-guard");
    expect(issueTitle(holdOf("rusqlite-guard"), VERDICTS["rusqlite-guard"])).toBe(
      "openmls_sqlite_storage 0.4.0 needs a newer rusqlite — move the OpenMLS crates and rusqlite together",
    );
    expect(body).toContain("Move the OpenMLS crates and `rusqlite` together");
    expect(body).toContain('"Moving to a newer OpenMLS" in `mobile/modules/two42-mls/README.md`');
    expect(body).toContain("A store written by the old version still opens");
  });

  it("the README section the rusqlite issue names exists", () => {
    const readme = readFileSync(new URL("mobile/modules/two42-mls/README.md", root), "utf8");
    expect(readme).toContain("## Moving to a newer OpenMLS");
  });

  it("the OpenTelemetry issue names the five versions, what was proved and the preview check", () => {
    const body = bodyFor("otel-3-guard");
    for (const name of OTEL_PACKAGES) expect(body).toContain(`- \`${name}\` 3.2.0`);
    expect(body).toContain("The watcher proved only that the build traces the packages.");
    expect(body).toContain("Deploy a preview with `OTEL_EXPORTER_OTLP_ENDPOINT` set");
  });

  it("every issue that offers a higher range also names the watcher list, where the same range goes", () => {
    const raises = HOLDS.filter((hold) => hold.issue.move.some((item) => /\braise/i.test(item)));
    expect(raises.map((hold) => hold.id)).toEqual(HOLDS.filter((hold) => hold.id !== "npm-12-guard").map((hold) => hold.id));
    for (const hold of raises) {
      const move = bodyFor(hold.id).split("## To move the hold")[1].split("## Check before the hold moves")[0];
      expect(move, hold.id).toContain("set the same range in this hold's entry in `scripts/ci/hold-watch/holds.mjs`");
    }
  });

  it("the review-date issue names the date and the place to set a new one", () => {
    const hold = holdOf("node-runtime-guard");
    const body = bodyFor("node-runtime-guard", REVIEW);
    expect(issueTitle(hold, REVIEW)).toBe("Review the Node 26 runtime guard");
    expect(body).toContain("passed its review date (2027-04-01)");
    expect(body).toContain("`reviewBy` in `scripts/ci/hold-watch/holds.mjs`");
    expect(readMarker(body)).toEqual({ hold: "node-runtime-guard", kind: "review-date", date: "2027-04-01" });
  });

  it("keeps today's titles for the three watchers that already ran", () => {
    expect(issueTitle(holdOf("npm-12-guard"), VERDICTS["npm-12-guard"])).toBe(
      "npm 12.3.0 fixes the lockfile failure — remove Renovate's npm 11 constraint",
    );
    expect(issueTitle(holdOf("fullcalendar-v7-guard"), VERDICTS["fullcalendar-v7-guard"])).toBe(
      "FullCalendar v7 is fully stable — enable the Renovate upgrade",
    );
    expect(issueTitle(holdOf("node-runtime-guard"), VERDICTS["node-runtime-guard"])).toBe(
      "Vercel now runs Node 28 — lift the node-runtime-guard",
    );
  });
});

describe("the marker", () => {
  it("is null for a body without one", () => {
    expect(readMarker("Vercel now includes 26.x.\n\n_Opened automatically by the vercel-node-watch workflow._")).toBeNull();
    expect(readMarker(null)).toBeNull();
  });

  it("is still read when someone adds text below it", () => {
    const body = bodyFor("eslint-10-guard");
    const expected = { hold: "eslint-10-guard", kind: "version", versions: VERDICTS["eslint-10-guard"].versions };
    expect(readMarker(`${body}\n`)).toEqual(expected);
    expect(readMarker(`${body}\n\nA note from the maintainer.`)).toEqual(expected);
  });

  it("reads the last one when a body has two", () => {
    const first = markerFor(holdOf("rusqlite-guard"), VERDICTS["rusqlite-guard"]);
    expect(readMarker(`${first}\n\n${bodyFor("eslint-10-guard")}\n\nA note.`).hold).toBe("eslint-10-guard");
  });

  it("throws when it is there and cannot be read", () => {
    expect(() => readMarker("<!-- hold-watch {oops -->")).toThrow(/not JSON/);
    expect(() => readMarker('<!-- hold-watch {"kind":"version"} -->')).toThrow(/names no hold/);
    expect(() => readMarker('<!-- hold-watch {"hold":"x","kind":"version","versions":{}} -->')).toThrow(/names no version/);
    expect(() => readMarker('<!-- hold-watch {"hold":"x","kind":"version","versions":{"a":"next"}} -->')).toThrow(/names no version/);
    expect(() => readMarker('<!-- hold-watch {"hold":"x","kind":"review-date","date":"soon"} -->')).toThrow(/names no review date/);
  });
});

describe("which issues count as a watcher's", () => {
  const body = bodyFor("eslint-10-guard");

  it("counts an issue the workflow opened", () => {
    expect(watcherIssues([botIssue(7, "closed", "eslint-10-guard")])).toEqual([
      { number: 7, state: "closed", marker: readMarker(body) },
    ]);
  });

  it("ignores a copy that another account opened, a pull request, and a bot issue with no marker", () => {
    const copies = [
      { number: 1, state: "open", user: { login: "someone", type: "User" }, body },
      { number: 2, state: "closed", user: { login: "someone", type: "User" }, body },
      { number: 3, state: "open", user: { login: "github-actions[bot]", type: "User" }, body },
      { number: 4, state: "open", user: { login: "renovate[bot]", type: "Bot" }, body },
      { number: 5, state: "open", user: BOT, body, pull_request: {} },
      { number: 629, state: "closed", user: BOT, body: "_Opened automatically by the vercel-node-watch workflow._" },
    ];
    expect(watcherIssues(copies)).toEqual([]);
  });

  it("fails on a workflow issue whose marker cannot be read, and names the issue", () => {
    const broken = { number: 9, state: "closed", user: BOT, body: "<!-- hold-watch {oops -->" };
    expect(() => watcherIssues([broken])).toThrow(/Issue #9/);
  });
});

describe("the rule that decides whether to open an issue", () => {
  const hold = holdOf("eslint-10-guard");
  const found = (version) => ({ status: "gone", versions: { "eslint-plugin-react": version } });
  const issue = (number, state, version, id = "eslint-10-guard") => ({
    number,
    state,
    marker: { hold: id, kind: "version", versions: { "eslint-plugin-react": version } },
  });

  it("opens the first issue", () => {
    expect(decide({ hold, verdict: found("1.0.0"), issues: [] }).open).toBe(true);
  });

  it("opens no second issue while one is open, even when upstream is newer", () => {
    expect(decide({ hold, verdict: found("1.0.0"), issues: [issue(5, "open", "1.0.0")] })).toEqual({
      open: false,
      reason: "issue #5 is open",
    });
    expect(decide({ hold, verdict: found("2.0.0"), issues: [issue(5, "open", "1.0.0")] }).open).toBe(false);
    expect(
      decide({ hold, verdict: found("2.0.0"), issues: [issue(4, "closed", "1.0.0"), issue(5, "open", "1.5.0")] }).open,
    ).toBe(false);
  });

  it("opens none for the version a closed issue named, or an older one", () => {
    expect(decide({ hold, verdict: found("1.0.0"), issues: [issue(5, "closed", "1.0.0")] }).open).toBe(false);
    expect(decide({ hold, verdict: found("0.9.0"), issues: [issue(5, "closed", "1.0.0")] }).open).toBe(false);
  });

  it("opens one when upstream is newer than the newest version a closed issue names", () => {
    expect(decide({ hold, verdict: found("1.1.0"), issues: [issue(5, "closed", "1.0.0")] }).open).toBe(true);
    const two = [issue(5, "closed", "1.0.0"), issue(8, "closed", "1.10.0")];
    expect(decide({ hold, verdict: found("1.9.0"), issues: two }).open).toBe(false);
    expect(decide({ hold, verdict: found("1.10.0"), issues: two }).open).toBe(false);
    expect(decide({ hold, verdict: found("1.10.1"), issues: two }).open).toBe(true);
  });

  it("ignores the issues of another hold", () => {
    const other = [issue(5, "open", "1.0.0", "typescript-7-guard"), issue(6, "closed", "9.0.0", "typescript-7-guard")];
    expect(decide({ hold, verdict: found("1.0.0"), issues: other }).open).toBe(true);
  });

  it("for a hold with several packages, a newer version of any one is enough", () => {
    const otel = holdOf("otel-3-guard");
    const closed = [{ number: 5, state: "closed", marker: { hold: otel.id, kind: "version", versions: otelVersions } }];
    const same = { status: "gone", versions: otelVersions };
    const oneNewer = { status: "gone", versions: { ...otelVersions, "@opentelemetry/sdk-node": "3.2.1" } };
    expect(decide({ hold: otel, verdict: same, issues: closed }).open).toBe(false);
    expect(decide({ hold: otel, verdict: oneNewer, issues: closed }).open).toBe(true);
  });

  it("counts a package no closed issue named as newer", () => {
    const fullcalendar = holdOf("fullcalendar-v7-guard");
    const closed = [
      { number: 5, state: "closed", marker: { hold: fullcalendar.id, kind: "version", versions: { "@fullcalendar/core": "7.2.0" } } },
    ];
    const verdict = { status: "gone", versions: { "@fullcalendar/core": "7.2.0", "@fullcalendar/list": "7.2.0" } };
    expect(decide({ hold: fullcalendar, verdict, issues: closed }).open).toBe(true);
  });

  describe("the two kinds of Node issue", () => {
    const node = holdOf("node-runtime-guard");
    const review = (number, state, date) => ({
      number,
      state,
      marker: { hold: node.id, kind: "review-date", date },
    });
    const newer = { status: "gone", versions: { node: "28" } };

    it("a closed review-date issue does not come back while the date is unchanged", () => {
      expect(decide({ hold: node, verdict: REVIEW, issues: [review(5, "closed", "2027-04-01")] }).open).toBe(false);
    });

    it("it comes back once a later review date has passed", () => {
      const later = { ...REVIEW, date: "2027-10-01" };
      expect(decide({ hold: node, verdict: later, issues: [review(5, "closed", "2027-04-01")] }).open).toBe(true);
      const two = [review(5, "closed", "2027-04-01"), review(9, "closed", "2027-10-01")];
      expect(decide({ hold: node, verdict: later, issues: two }).open).toBe(false);
    });

    it("an open review-date issue stops a second one, and does not stop the issue for a newer Node", () => {
      const open = [review(5, "open", "2027-04-01")];
      expect(decide({ hold: node, verdict: REVIEW, issues: open }).open).toBe(false);
      expect(decide({ hold: node, verdict: newer, issues: open }).open).toBe(true);
    });

    it("a review-date issue is never read as a version, and a newer-Node issue never as a review", () => {
      expect(decide({ hold: node, verdict: newer, issues: [review(5, "closed", "2027-04-01")] }).open).toBe(true);
      const versionIssue = [{ number: 6, state: "closed", marker: { hold: node.id, kind: "version", versions: { node: "28" } } }];
      expect(decide({ hold: node, verdict: REVIEW, issues: versionIssue }).open).toBe(true);
      expect(decide({ hold: node, verdict: newer, issues: versionIssue }).open).toBe(false);
      expect(decide({ hold: node, verdict: { status: "gone", versions: { node: "30" } }, issues: versionIssue }).open).toBe(true);
    });
  });
});

describe("a run of the watchers", () => {
  const REPLIES = {
    "https://registry.npmjs.org/eslint-plugin-react": fixture("eslint-plugin-react.json"),
    "https://registry.npmjs.org/eslint": fixture("eslint.json"),
    "https://registry.npmjs.org/typescript-eslint": fixture("typescript-eslint.json"),
    "https://registry.npmjs.org/typescript": fixture("typescript.json"),
    "https://index.crates.io/op/en/openmls_sqlite_storage": fixture("openmls_sqlite_storage.jsonl"),
    "https://index.crates.io/ru/sq/rusqlite": fixture("rusqlite.jsonl"),
    "https://vercel.com/docs/functions/runtimes/node-js/node-js-versions.md": fixture("vercel-node-versions.md"),
  };
  for (const [name, packument] of Object.entries(JSON.parse(fixture("fullcalendar.json")))) {
    REPLIES[`https://registry.npmjs.org/${name.replace("/", "%2F")}`] = JSON.stringify(packument);
  }
  const ISSUES_URL = "https://api.github.com/repos/cwaits6/two42/issues";

  /** A stand-in for fetch: the recorded replies, the given issue list, and a record of every call. */
  function standIn({ issues = [], replies = REPLIES } = {}) {
    const calls = [];
    const fetch = async (url, init = {}) => {
      const method = init.method ?? "GET";
      calls.push({ method, url, init });
      const reply = (status, text) => ({ ok: status < 400, status, text: async () => text, json: async () => JSON.parse(text) });
      if (url.startsWith(`${ISSUES_URL}?`)) {
        // GitHub's defaults: open issues only, 30 to a page.
        const query = new URL(url).searchParams;
        const state = query.get("state") ?? "open";
        const size = Number(query.get("per_page") ?? 30);
        const page = Number(query.get("page") ?? 1);
        const listed = issues.filter((issue) => state === "all" || issue.state === state);
        return reply(200, JSON.stringify(listed.slice((page - 1) * size, page * size)));
      }
      if (url === ISSUES_URL && method === "POST") return reply(201, JSON.stringify({ number: 1600 }));
      return url in replies ? reply(200, replies[url]) : reply(404, "not found");
    };
    return { fetch, calls };
  }

  const otelGone = JSON.stringify({ status: "gone", versions: otelVersions, missing: [], reason: "traced" });
  const env = {
    GH_REPO: "cwaits6/two42",
    GH_TOKEN: "token",
    GITHUB_SHA: "abc123",
    NPM_PROBE: '{"status":"stands","version":"12.2.3"}',
    OTEL_PROBE: JSON.stringify({ status: "stands", versions: otelVersions, missing: ["forwarded-parse"], reason: "not-traced" }),
  };
  const run = async ({ issues, replies, ...options } = {}) => {
    const { fetch, calls } = standIn({ issues, replies });
    const lines = [];
    const result = await runWatchers({
      holds: HOLDS,
      configText,
      packageJson,
      env,
      fetch,
      today: "2026-12-28",
      log: (line) => lines.push(line),
      ...options,
    });
    return { ...result, calls, log: lines.join("\n"), posts: calls.filter((call) => call.method === "POST") };
  };

  it("logs what every watcher read and its verdict, and today opens only the rusqlite issue", async () => {
    const { failed, opened, log, posts, calls } = await run();
    expect(failed).toEqual([]);
    for (const hold of HOLDS) expect(log).toMatch(new RegExp(`^${hold.id}: read .*; verdict: `, "m"));
    expect(log).toContain("@fullcalendar/luxon3 6.1.22");
    expect(log).toContain('eslint-10-guard: read eslint-plugin-react 7.37.5, which accepts eslint "^3 || ^4 || ^5 || ^6 || ^7 || ^8 || ^9.7"');
    expect(log).toContain('typescript-7-guard: read typescript-eslint 8.77.0, which accepts typescript ">=4.8.4 <6.1.0"');
    expect(opened.map((issue) => issue.hold)).toEqual(["rusqlite-guard"]);
    expect(posts).toHaveLength(1);
    const sent = JSON.parse(posts[0].init.body);
    expect(Object.keys(sent)).toEqual(["title", "body"]);
    expect(sent.body).toContain("abc123/renovate.json5#L");
    expect(posts[0].init.headers.Authorization).toBe("Bearer token");
    expect(calls.every((call) => call.method === "GET" || call.method === "POST")).toBe(true);
  });

  it("sends the token to GitHub only", async () => {
    const { calls } = await run();
    for (const call of calls) {
      const sentToken = JSON.stringify(call.init.headers ?? {}).includes("token");
      expect(sentToken, call.url).toBe(call.url.startsWith("https://api.github.com/"));
    }
  });

  it("opens no second issue while the first is open, and never edits one", async () => {
    const { opened, posts, calls, log } = await run({ issues: [botIssue(1600, "open", "rusqlite-guard")] });
    expect(opened).toEqual([]);
    expect(posts).toEqual([]);
    expect(calls.every((call) => call.method === "GET")).toBe(true);
    expect(log).toContain("rusqlite-guard: no issue opened: issue #1600 is open.");
  });

  it("still counts an issue after someone added text below its marker", async () => {
    const noted = (state) => {
      const issue = botIssue(1600, state, "rusqlite-guard");
      return { ...issue, body: `${issue.body}\n\nWaiting on the next OpenMLS release.` };
    };
    expect((await run({ issues: [noted("open")] })).posts).toEqual([]);
    expect((await run({ issues: [noted("closed")] })).posts).toEqual([]);
  });

  it("opens none after the maintainer closed the issue for the same upstream version", async () => {
    const { posts, log } = await run({ issues: [botIssue(1600, "closed", "rusqlite-guard")] });
    expect(posts).toEqual([]);
    expect(log).toContain("a closed issue names these versions");
  });

  it("opens one new issue when a newer upstream version also meets the condition", async () => {
    const older = { ...VERDICTS["rusqlite-guard"], versions: { openmls_sqlite_storage: "0.3.5" } };
    const { posts } = await run({ issues: [botIssue(1500, "closed", "rusqlite-guard", older)] });
    expect(posts).toHaveLength(1);
    expect(JSON.parse(posts[0].init.body).title).toContain("openmls_sqlite_storage 0.4.0");
  });

  it("is not stopped by an issue the workflow did not open, open or closed", async () => {
    const body = bodyFor("rusqlite-guard");
    const title = issueTitle(holdOf("rusqlite-guard"), VERDICTS["rusqlite-guard"]);
    const copies = [
      { number: 1, state: "open", title, body, user: { login: "someone", type: "User" } },
      { number: 2, state: "closed", title, body, user: { login: "someone", type: "User" } },
    ];
    expect((await run({ issues: copies })).posts).toHaveLength(1);
  });

  it("reads every page of the issue list", async () => {
    const filler = Array.from({ length: 100 }, (_, i) => ({ number: i + 1, state: "closed", user: BOT, body: "ZAP scan" }));
    const { posts, calls } = await run({ issues: [...filler, botIssue(1600, "open", "rusqlite-guard")] });
    expect(posts).toEqual([]);
    expect(calls.filter((call) => call.url.startsWith(`${ISSUES_URL}?`))).toHaveLength(2);
    expect(calls.find((call) => call.url.startsWith(`${ISSUES_URL}?`)).url).toContain("creator=github-actions%5Bbot%5D");
  });

  it("opens the issue for a probe's verdict of gone, with the versions it built", async () => {
    const { posts } = await run({ select: "otel-3-guard", env: { ...env, OTEL_PROBE: otelGone } });
    expect(posts).toHaveLength(1);
    const sent = JSON.parse(posts[0].init.body);
    expect(sent.title).toContain("check a preview before lifting the hold");
    expect(sent.body).toContain("- `@opentelemetry/sdk-node` 3.2.0");
  });

  it("runs one hold when asked, and reads nothing for the others", async () => {
    const { calls, log } = await run({ select: "eslint-10-guard" });
    expect(log).not.toContain("rusqlite-guard");
    expect(calls.map((call) => call.url).filter((url) => !url.startsWith(ISSUES_URL))).toEqual([
      "https://registry.npmjs.org/eslint-plugin-react",
      "https://registry.npmjs.org/eslint",
    ]);
    await expect(run({ select: "no-such-guard" })).rejects.toThrow(/No hold is named/);
  });

  it("does nothing and does not fail for a hold that is gone from renovate.json5", async () => {
    const parsed = parseRenovateConfig(configText);
    const { startLine, endLine } = parsed.rules.find(({ rule }) => String(rule.description).startsWith("Hold rusqlite"));
    const lines = configText.split("\n");
    lines.splice(startLine - 1, endLine - startLine + 1);
    const { failed, opened, calls, log } = await run({ select: "rusqlite-guard", configText: lines.join("\n") });
    expect(failed).toEqual([]);
    expect(opened).toEqual([]);
    expect(calls).toEqual([]);
    expect(log).toBe("rusqlite-guard: the hold is gone from renovate.json5; nothing to watch.");
  });

  it("fails a watcher that cannot read its source, and still runs the others", async () => {
    const replies = { ...REPLIES };
    delete replies["https://registry.npmjs.org/eslint-plugin-react"];
    replies["https://vercel.com/docs/functions/runtimes/node-js/node-js-versions.md"] = "<html>moved</html>";
    replies["https://registry.npmjs.org/typescript-eslint"] = JSON.stringify({ name: "typescript-eslint" });
    const { failed, log, posts } = await run({ replies, env: { ...env, NPM_PROBE: "" } });
    expect(failed).toEqual(["npm-12-guard", "node-runtime-guard", "eslint-10-guard", "typescript-7-guard"]);
    expect(log).toContain("eslint-10-guard: failed: https://registry.npmjs.org/eslint-plugin-react answered 404.");
    expect(log).toContain("npm-12-guard: failed: The npm probe gave no result");
    expect(posts).toHaveLength(1);
  });

  it("fails a watcher whose reason is gone when the issue list cannot be read", async () => {
    const { fetch } = standIn();
    const failing = async (url, init) =>
      url.startsWith(`${ISSUES_URL}?`) ? { ok: false, status: 502 } : fetch(url, init);
    const lines = [];
    const { failed, opened } = await runWatchers({
      holds: HOLDS,
      configText,
      packageJson,
      env,
      fetch: failing,
      today: "2026-12-28",
      log: (line) => lines.push(line),
    });
    expect(failed).toEqual(["rusqlite-guard"]);
    expect(opened).toEqual([]);
    expect(lines.join("\n")).toContain("rusqlite-guard: failed: GitHub answered 502");
  });

  it("fails on a renovate.json5 that does not parse", async () => {
    await expect(run({ configText: "{ packageRules: [] }" })).rejects.toThrow(/does not parse/);
  });

  it("a dry run logs the issue it would open and creates none", async () => {
    const { opened, posts, log, failed } = await run({ dryRun: true, env: { GITHUB_SHA: "abc123" } });
    expect(failed).toEqual([]);
    expect(posts).toEqual([]);
    expect(opened.map((issue) => issue.hold)).toEqual(["rusqlite-guard"]);
    expect(log).toContain("rusqlite-guard: would open an issue");
    expect(log).toContain("npm-12-guard: skipped: NPM_PROBE is not set.");
  });

  describe("the command's exit code", () => {
    const files = { "renovate.json5": configText, "package.json": JSON.stringify(packageJson) };
    const command = async ({ replies, readText = (path) => files[path], args = [] } = {}) => {
      const { fetch, calls } = standIn({ replies });
      const out = [];
      const err = [];
      const code = await main({
        holds: HOLDS,
        args,
        env,
        readText,
        fetch,
        today: "2026-12-28",
        out: (text) => out.push(text),
        err: (text) => err.push(text),
      });
      return { code, out: out.join(""), err: err.join(""), posts: calls.filter((call) => call.method === "POST") };
    };

    it("is 0 when every watcher read its source", async () => {
      const { code, out, err, posts } = await command();
      expect(code).toBe(0);
      expect(err).toBe("");
      expect(out).toContain("rusqlite-guard: opened issue #1600");
      expect(posts).toHaveLength(1);
    });

    it("is 1 when a watcher cannot read its source, and names it", async () => {
      const replies = { ...REPLIES };
      delete replies["https://registry.npmjs.org/eslint-plugin-react"];
      const { code, err } = await command({ replies });
      expect(code).toBe(1);
      expect(err).toBe("Failed: eslint-10-guard\n");
    });

    it("is 1 when the run cannot start", async () => {
      const unreadable = await command({ readText: (path) => (path === "renovate.json5" ? "{ packageRules: [] }" : files[path]) });
      expect(unreadable.code).toBe(1);
      expect(unreadable.err).toContain("renovate.json5 does not parse");
      const unknown = await command({ args: ["--hold=no-such-guard"] });
      expect(unknown.code).toBe(1);
      expect(unknown.err).toContain("No hold is named");
    });

    it("opens nothing with --dry-run, or without a token", async () => {
      expect((await command({ args: ["--dry-run"] })).posts).toEqual([]);
      const { fetch, calls } = standIn();
      const code = await main({ holds: HOLDS, args: [], env: { ...env, GH_TOKEN: "" }, readText: (path) => files[path], fetch, today: "2026-12-28", out: () => {}, err: () => {} });
      expect(code).toBe(0);
      expect(calls.filter((call) => call.method === "POST")).toEqual([]);
    });
  });
});
