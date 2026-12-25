// The issues the hold watchers open: what one says, how a later run finds it
// again, and the rule that decides whether to open another.
//
// A watcher counts an issue only when the workflow's own account opened it
// and its body holds the watcher's marker. Anyone can open a public issue
// that looks like a watcher's, so the title and the text prove nothing.

import { compareVersions, parseVersion } from "./versions.mjs";

const BOT_LOGIN = "github-actions[bot]";
const MARKER = /<!-- hold-watch (.*?) -->/g;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const API = "https://api.github.com";

/** The marker a watcher's issue ends with: the hold and the versions, or the review date, it names. */
export function markerFor(hold, verdict) {
  const data =
    verdict.status === "review"
      ? { hold: hold.id, kind: "review-date", date: verdict.date }
      : { hold: hold.id, kind: "version", versions: verdict.versions };
  return `<!-- hold-watch ${JSON.stringify(data)} -->`;
}

/**
 * The marker in an issue body: the last one, since issueBody() writes it at
 * the end and a person may add text below it. Null when the body has none.
 * Throws when that marker cannot be read.
 */
export function readMarker(body) {
  const match = [...String(body ?? "").matchAll(MARKER)].at(-1);
  if (!match) return null;
  let data;
  try {
    data = JSON.parse(match[1]);
  } catch {
    throw new Error("the hold-watch marker is not JSON");
  }
  if (typeof data?.hold !== "string") throw new Error("the hold-watch marker names no hold");
  if (data.kind === "review-date") {
    if (!DATE.test(data.date ?? "")) throw new Error("the hold-watch marker names no review date");
    return { hold: data.hold, kind: "review-date", date: data.date };
  }
  const versions = data.kind === "version" ? Object.entries(data.versions ?? {}) : [];
  if (versions.length === 0 || versions.some(([, version]) => !parseVersion(version))) {
    throw new Error("the hold-watch marker names no version");
  }
  return { hold: data.hold, kind: "version", versions: Object.fromEntries(versions) };
}

/**
 * The watcher issues among a page of the repository's issues: opened by the
 * workflow's account, not a pull request, and holding a marker.
 */
export function watcherIssues(items) {
  const issues = [];
  for (const item of items) {
    if (item?.pull_request || item?.user?.login !== BOT_LOGIN || item?.user?.type !== "Bot") continue;
    let marker;
    try {
      marker = readMarker(item.body);
    } catch (error) {
      throw new Error(`Issue #${item.number}: ${error.message}. Fix or remove the marker in the issue.`);
    }
    if (marker) issues.push({ number: item.number, state: item.state, marker });
  }
  return issues;
}

/**
 * Whether to open an issue for a verdict of "gone" or "review", given the
 * watcher issues that exist. An open issue of the same hold and kind stops
 * it. A closed one stops it until upstream moves past what it named: a newer
 * version of any package of the hold, or a later review date.
 */
export function decide({ hold, verdict, issues }) {
  const kind = verdict.status === "review" ? "review-date" : "version";
  const mine = issues.filter((issue) => issue.marker.hold === hold.id && issue.marker.kind === kind);
  const open = mine.find((issue) => issue.state === "open");
  if (open) return { open: false, reason: `issue #${open.number} is open` };
  const closed = mine.filter((issue) => issue.state !== "open");
  if (closed.length === 0) return { open: true, reason: "no issue yet" };

  if (kind === "review-date") {
    const newest = closed.map((issue) => issue.marker.date).sort().at(-1);
    return verdict.date > newest
      ? { open: true, reason: `the review date moved past ${newest}` }
      : { open: false, reason: `a closed issue covers the review date ${newest}` };
  }

  const named = {};
  for (const issue of closed) {
    for (const [name, version] of Object.entries(issue.marker.versions)) {
      if (named[name] === undefined || compareVersions(version, named[name]) > 0) named[name] = version;
    }
  }
  const newer = Object.entries(verdict.versions).filter(
    ([name, version]) => named[name] === undefined || compareVersions(version, named[name]) > 0,
  );
  return newer.length
    ? { open: true, reason: `${newer.map(([name, version]) => `${name} ${version}`).join(", ")} is newer than any closed issue names` }
    : { open: false, reason: "a closed issue names these versions" };
}

const textsOf = (hold, verdict) => (verdict.status === "review" ? hold.reviewIssue : hold.issue);

export function issueTitle(hold, verdict) {
  return textsOf(hold, verdict).title(verdict);
}

/**
 * The issue body. `parts` are the hold's rules still in renovate.json5, with
 * their lines; `repo` and `sha` make the links to those lines permanent.
 */
export function issueBody({ hold, verdict, parts, repo, sha }) {
  const texts = textsOf(hold, verdict);
  const review = verdict.status === "review";
  const lead = review
    ? `The \`${hold.id}\` hold in \`renovate.json5\` (${hold.name}) is due for review.`
    : `The \`${hold.id}\` hold in \`renovate.json5\` (${hold.name}) can move.`;
  const found = review
    ? [`None. Vercel lists nothing newer than Node ${verdict.heldMajor}.`]
    : Object.entries(verdict.versions).map(([name, version]) => `- \`${name}\` ${version}`);
  const lines = parts.map(({ startLine, endLine }) => {
    const label = startLine === endLine ? `line ${startLine}` : `lines ${startLine}-${endLine}`;
    const url = `https://github.com/${repo}/blob/${sha}/renovate.json5#L${startLine}-L${endLine}`;
    return `- [\`renovate.json5\` ${label}](${url})`;
  });
  return [
    `${lead} ${texts.why(verdict)}`,
    "## Versions found",
    found.join("\n"),
    "## To move the hold",
    [...lines, ...texts.move.map((item) => `- ${item}`)].join("\n"),
    "## Check before the hold moves",
    texts.check.map((item) => `- ${item}`).join("\n"),
    `_Opened automatically by the hold-watch workflow (${hold.id} watcher)._`,
    markerFor(hold, verdict),
  ].join("\n\n");
}

async function github(fetch, url, token, init = {}) {
  const response = await fetch(url, {
    ...init,
    headers: {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "hold-watch",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...init.headers,
    },
  });
  if (!response.ok) throw new Error(`GitHub answered ${response.status} for ${init.method ?? "GET"} ${url}`);
  return response.json();
}

/**
 * Every watcher issue in the repository, open and closed. Reads the issue
 * list, not search: search can miss an issue opened a moment ago.
 */
export async function listWatcherIssues({ fetch, repo, token }) {
  const items = [];
  for (let page = 1; ; page++) {
    const url = `${API}/repos/${repo}/issues?state=all&creator=${encodeURIComponent(BOT_LOGIN)}&per_page=100&page=${page}`;
    const batch = await github(fetch, url, token);
    if (!Array.isArray(batch)) throw new Error("GitHub's issue list is not a list.");
    items.push(...batch);
    if (batch.length < 100) break;
  }
  return watcherIssues(items);
}

export async function createIssue({ fetch, repo, token, title, body }) {
  const issue = await github(fetch, `${API}/repos/${repo}/issues`, token, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title, body }),
  });
  return issue.number;
}
