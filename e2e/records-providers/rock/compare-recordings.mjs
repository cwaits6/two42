// Compares the shape of what a freshly built Rock answered with the committed
// recordings, so a reply Rock has changed fails the nightly run instead of
// leaving the pull request tests passing against an old recording.
//
// Shape is which exchanges there are and, for each, the request two42 made,
// the status, the kind of body, and every field's name and type. No value is
// ever compared: Rock hands out new ids, guids and times on every install.
//
// Makes no request. Reads recordings/ beside this file and rock-recordings/ in
// RUNNER_TEMP (or the folder given as an argument), writes rock-drift.md to
// RUNNER_TEMP and exits 1 when anything differs.
import { appendFile, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const DRIFT_REPORT = "rock-drift.md";
const FIXTURE_FILE = "rock-fixtures.json";
// The parts of a query that say what two42 asked for. The rest ($filter, the
// photo's id, the person sent to a workflow) carry ids and names.
const COMPARED_QUERY_VALUES = ["$select", "$expand", "$orderby", "$top", "$skip"];
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/;
const GUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const JPEG_START = "/9j/";

function typeOf(value) {
  if (value === null || value === undefined) return "null";
  if (Array.isArray(value)) return "list";
  if (typeof value === "string") return DATE_TIME.test(value) ? "date-time" : GUID.test(value) ? "guid" : "string";
  return typeof value;
}

/**
 * A JSON value with its values taken out: the types seen, each field of an
 * object, and what a list holds. A list's rows are folded into one shape, in
 * which a field knows whether every row had it.
 */
export function shapeOf(value) {
  const shape = { types: new Set(), seen: 0, fields: new Map(), rows: null };
  fold(shape, value);
  return shape;
}

function fold(shape, value) {
  const type = typeOf(value);
  shape.types.add(type);
  shape.seen += 1;
  if (type === "object") {
    shape.objects = (shape.objects ?? 0) + 1;
    for (const [name, inner] of Object.entries(value)) {
      if (!shape.fields.has(name)) shape.fields.set(name, { types: new Set(), seen: 0, fields: new Map(), rows: null });
      fold(shape.fields.get(name), inner);
    }
  } else if (type === "list") {
    (shape.lengths ??= []).push(value.length);
    shape.rows ??= { types: new Set(), seen: 0, fields: new Map(), rows: null };
    for (const row of value) fold(shape.rows, row);
  }
}

const known = (shape) => [...shape.types].filter((type) => type !== "null").sort();

/** Differences between two shapes, as { kind, field, detail }. Null agrees with any type, an empty list with any rows. */
function compareShapes(committed, fresh, path, out) {
  const [was, now] = [known(committed), known(fresh)];
  if (was.length === 0 || now.length === 0) return;
  const field = path || "the reply";
  if (was.join() !== now.join()) {
    out.push({ kind: "changed", field, detail: `${was.join(" or ")} -> ${now.join(" or ")}` });
    return;
  }
  for (const name of new Set([...committed.fields.keys(), ...fresh.fields.keys()])) {
    const inner = path ? `${path}/${name}` : name;
    const [a, b] = [committed.fields.get(name), fresh.fields.get(name)];
    if (!b) out.push({ kind: "removed", field: inner });
    else if (!a) out.push({ kind: "added", field: inner });
    else {
      const [everyA, everyB] = [a.seen === committed.objects, b.seen === fresh.objects];
      if (everyA !== everyB) {
        const say = (every) => (every ? "on every row" : "on only some rows");
        out.push({ kind: "changed", field: inner, detail: `${say(everyA)} -> ${say(everyB)}` });
      }
      compareShapes(a, b, inner, out);
    }
  }
  if (!committed.rows || !fresh.rows) return;
  // A reply's own row count is reported by compareExchange. The test church is the same on both sides, so a list inside it holds as many rows.
  if (path && committed.rows.seen !== fresh.rows.seen) {
    out.push({ kind: "changed", field: `rows in ${path}`, detail: `${committed.rows.seen} -> ${fresh.rows.seen}` });
  } else if (path) {
    // Parent rows have no stable key, so each side's list lengths are compared sorted. When a list turned null on one side the counts can't be paired.
    const [was, now] = [committed.lengths, fresh.lengths].map((lengths) => [...lengths].sort((x, y) => x - y).join(", "));
    if (committed.lengths.length === fresh.lengths.length && was !== now) {
      out.push({ kind: "changed", field: `rows in each ${path}`, detail: `${was} -> ${now}` });
    }
  }
  if (committed.rows.seen > 0 && fresh.rows.seen > 0) compareShapes(committed.rows, fresh.rows, path, out);
}

const mediaType = (contentType) => String(contentType ?? "").split(";")[0].trim().toLowerCase() || "none";

function bodyKind(exchange) {
  if ("base64" in exchange) return exchange.base64.startsWith(JPEG_START) ? "a JPEG image" : "an image that isn't a JPEG";
  if ("json" in exchange) return "JSON";
  if ("text" in exchange) return "text";
  return "nothing";
}

/** What two42 asked, with every id taken out. */
function requestOf(exchange) {
  const query = exchange.query ?? {};
  return {
    key: exchange.key,
    method: exchange.method,
    path: String(exchange.path).replace(/\d+/g, "{id}"),
    parameters: Object.keys(query).sort().join(", ") || "none",
    ...Object.fromEntries(COMPARED_QUERY_VALUES.filter((name) => name in query).map((name) => [name, query[name]])),
  };
}

function compareExchange(committed, fresh) {
  const out = [];
  const [asked, asks] = [requestOf(committed), requestOf(fresh)];
  for (const part of new Set([...Object.keys(asked), ...Object.keys(asks)])) {
    if (asked[part] !== asks[part]) out.push({ kind: "request", field: part, detail: `${asked[part] ?? "absent"} -> ${asks[part] ?? "absent"}` });
  }
  if (committed.status !== fresh.status) out.push({ kind: "changed", field: "status", detail: `${committed.status} -> ${fresh.status}` });
  const [wasMedia, nowMedia] = [mediaType(committed.contentType), mediaType(fresh.contentType)];
  if (wasMedia !== nowMedia) out.push({ kind: "changed", field: "content type", detail: `${wasMedia} -> ${nowMedia}` });
  const [wasBody, nowBody] = [bodyKind(committed), bodyKind(fresh)];
  if (wasBody !== nowBody) out.push({ kind: "changed", field: "body", detail: `${wasBody} -> ${nowBody}` });
  else if (wasBody === "JSON") {
    if (Array.isArray(committed.json) && Array.isArray(fresh.json) && committed.json.length !== fresh.json.length) {
      out.push({ kind: "changed", field: "rows", detail: `${committed.json.length} -> ${fresh.json.length}` });
    }
    compareShapes(shapeOf(committed.json), shapeOf(fresh.json), "", out);
  }
  return out;
}

/** Exchanges by name; a name used again in a file is told apart by its turn. */
function byName(exchanges) {
  const turns = new Map();
  const found = new Map();
  for (const exchange of exchanges ?? []) {
    const turn = (turns.get(exchange.name) ?? 0) + 1;
    turns.set(exchange.name, turn);
    found.set(turn === 1 ? exchange.name : `${exchange.name} (${turn})`, exchange);
  }
  return found;
}

/**
 * Compares two sets of recording files, each { "people.json": parsed, ... }
 * with the fixture file among them. Returns every difference as
 * { file, exchange, kind, field, detail }, where kind is added, removed,
 * changed or request, plus the Rock version of each side.
 */
export function compareRecordings(committed, fresh) {
  const versions = { committed: committed[FIXTURE_FILE]?.rockVersion ?? "unknown", fresh: fresh[FIXTURE_FILE]?.rockVersion ?? "unknown" };
  const [was, now] = [committed[FIXTURE_FILE]?.fingerprint, fresh[FIXTURE_FILE]?.fingerprint];
  // A different test church makes every other difference meaningless.
  if (!was || !now || was !== now) {
    return { versions, differences: [{ file: FIXTURE_FILE, exchange: "", kind: "changed", field: "the test church's fingerprint", detail: `${was ?? "absent"} -> ${now ?? "absent"}` }] };
  }
  const differences = [];
  const names = (files) => Object.keys(files).filter((name) => name !== FIXTURE_FILE);
  for (const file of [...new Set([...names(committed), ...names(fresh)])].sort()) {
    if (!fresh[file]) differences.push({ file, exchange: "", kind: "removed", field: "the recording" });
    else if (!committed[file]) differences.push({ file, exchange: "", kind: "added", field: "the recording" });
    else {
      const [a, b] = [byName(committed[file].exchanges), byName(fresh[file].exchanges)];
      for (const exchange of new Set([...a.keys(), ...b.keys()])) {
        if (!b.has(exchange)) differences.push({ file, exchange, kind: "removed", field: "the request" });
        else if (!a.has(exchange)) differences.push({ file, exchange, kind: "added", field: "the request" });
        else for (const difference of compareExchange(a.get(exchange), b.get(exchange))) differences.push({ file, exchange, ...difference });
      }
    }
  }
  return { versions, differences };
}

/** One difference as a line that names its recording and field, and says which side has what. */
export function describe({ file, exchange, kind, field, detail }) {
  const where = exchange ? `${file} ${exchange}` : file;
  const whole = field === "the recording" || field === "the request";
  if (kind === "added") {
    return whole
      ? `${where}: ${field} added (this run made it, no recording has it)`
      : `${where}: field added: ${field} (Rock sends it, the recording doesn't have it)`;
  }
  if (kind === "removed") {
    return whole
      ? `${where}: ${field} removed (recorded, and this run didn't make it)`
      : `${where}: field removed: ${field} (the recording has it, Rock no longer sends it)`;
  }
  if (kind === "request") return `${where}: the request changed: ${field}: ${detail}`;
  return `${where}: field changed: ${field}: ${detail}`;
}

export function report({ versions, differences }, runUrl = "") {
  const rock = versions.committed === versions.fresh
    ? `Both are of Rock ${versions.fresh}.`
    : `The recordings are of Rock ${versions.committed}; this run's Rock is ${versions.fresh}.`;
  const lines = ["", "## Drift check", ""];
  if (differences.length === 0) {
    lines.push(`Rock's replies have the same shape as the committed recordings. ${rock}`);
  } else {
    lines.push(
      `Rock's replies differ from the committed recordings in ${differences.length} place${differences.length === 1 ? "" : "s"}. ${rock}`,
      "",
      ...differences.map((difference) => `- \`${describe(difference)}\``),
      "",
      "Record again with `e2e/records-providers/rock/record.sh`, review the diff, and fix whatever in two42 reads a reply that changed. `e2e/records-providers/rock/README.md`, \"Drift check\", has the steps.",
    );
  }
  if (runUrl) lines.push("", `Run: ${runUrl}`);
  return lines.join("\n") + "\n";
}

export async function readRecordings(folder) {
  const files = {};
  for (const name of (await readdir(folder)).filter((file) => file.endsWith(".json")).sort()) {
    files[name] = JSON.parse(await readFile(join(folder, name), "utf8"));
  }
  return files;
}

if (import.meta.main) {
  const temp = process.env.RUNNER_TEMP;
  const freshFolder = process.argv[2] ?? (temp ? join(temp, "rock-recordings") : null);
  try {
    if (!freshFolder) throw new Error("Give the folder of fresh recordings, or set RUNNER_TEMP.");
    const committed = await readRecordings(join(dirname(fileURLToPath(import.meta.url)), "recordings"));
    const result = compareRecordings(committed, await readRecordings(freshFolder));
    const { GITHUB_SERVER_URL, GITHUB_REPOSITORY, GITHUB_RUN_ID, GITHUB_OUTPUT } = process.env;
    const runUrl = GITHUB_RUN_ID ? `${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}` : "";
    if (temp) await writeFile(join(temp, DRIFT_REPORT), report(result, runUrl));
    const drifted = result.differences.length > 0;
    // Tells the job that keeps the tracking issue a finished comparison from a run that broke before one.
    if (GITHUB_OUTPUT) await appendFile(GITHUB_OUTPUT, `compared=true\ndrift=${drifted}\n`);
    // Not stderr: Windows PowerShell can turn a native command's stderr into a failure of its own.
    for (const difference of result.differences) console.log(describe(difference));
    console.log(
      drifted
        ? `Rock's replies differ from the committed recordings in ${result.differences.length} place${result.differences.length === 1 ? "" : "s"}.`
        : `Rock ${result.versions.fresh}'s replies have the same shape as the committed recordings.`,
    );
    if (drifted) process.exitCode = 1;
  } catch (error) {
    console.log(`The recordings could not be compared: ${error?.message ?? error}`);
    process.exitCode = 2;
  }
}
