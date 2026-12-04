// A small client for Rock's v1 REST API, for the seed and its check. It only
// ever talks to a Rock on this machine, and never puts a key in a message.

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);
const REQUEST_TIMEOUT_MS = 5 * 60_000;

/**
 * The seed writes people and security rules, so it must never reach a Rock it
 * did not build: not the public demo, not a church's. A Rock built for the
 * run is always on the runner itself.
 */
export function assertLoopback(baseUrl) {
  let url;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new Error("The Rock address is not a URL.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("The Rock address must be http or https.");
  }
  if (!LOOPBACK_HOSTS.has(url.hostname)) {
    throw new Error(`Refusing ${url.hostname}: the seed only runs against a Rock on this machine.`);
  }
  if (url.username || url.password) {
    throw new Error("The Rock address must not carry credentials.");
  }
  return url;
}

export function requiredEnv(name) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set.`);
  return value;
}

export class RockRequestError extends Error {
  constructor(method, path, status, detail) {
    super(`${method} ${path} answered ${status}${detail ? `: ${detail}` : ""}`);
    this.name = "RockRequestError";
    this.status = status;
  }
}

export const odataString = (value) => `'${String(value).replaceAll("'", "''")}'`;
export const odataGuid = (guid) => `guid'${guid}'`;
export const anyOf = (field, values, format = String) => values.map((v) => `${field} eq ${format(v)}`).join(" or ");

/**
 * `key` may be empty for a request Rock answers without one. Every method
 * returns `{ status, body }` and leaves judging the status to the caller,
 * except `expect`, which throws unless the status is one of those listed.
 */
export function createRockClient({ baseUrl, key = "", fetcher = fetch }) {
  const root = assertLoopback(baseUrl);

  async function request(method, path, { query = {}, json, bytes, accept = "application/json" } = {}) {
    const url = new URL(path.replace(/^\//, ""), root);
    for (const [name, value] of Object.entries(query)) url.searchParams.set(name, String(value));
    // A redirect could name any host, so the guard is applied to what is sent.
    assertLoopback(url.href);

    const headers = { Accept: accept };
    if (key) headers["Authorization-Token"] = key;
    let body;
    if (json !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(json);
    } else if (bytes !== undefined) {
      headers["Content-Type"] = "application/octet-stream";
      body = bytes;
    }

    let response;
    try {
      response = await fetcher(url, {
        method,
        headers,
        body,
        redirect: "manual",
        cache: "no-store",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      throw new RockRequestError(method, path, "no response", error?.cause?.code ?? error?.name);
    }

    if (accept !== "application/json") {
      return { status: response.status, body: new Uint8Array(await response.arrayBuffer()) };
    }
    const text = await response.text();
    let parsed = text;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      // Rock answers some errors with a page; the caller sees the status.
    }
    return { status: response.status, body: parsed };
  }

  async function expect(statuses, method, path, options) {
    const answer = await request(method, path, options);
    if (!statuses.includes(answer.status)) {
      const detail = describe(answer.body);
      throw new RockRequestError(method, path, answer.status, key ? detail.replaceAll(key, "***") : detail);
    }
    return answer.body;
  }

  /** Rows of a list read; anything but a 200 with an array is an error. */
  async function list(path, query) {
    const body = await expect([200], "GET", path, { query });
    if (!Array.isArray(body)) throw new RockRequestError("GET", path, 200, "not a list");
    return body;
  }

  /** The one row a filter must name, such as a system row found by Guid. */
  async function one(path, query, what) {
    const rows = await list(path, query);
    if (rows.length !== 1) throw new Error(`Expected one ${what}, found ${rows.length}.`);
    return rows[0];
  }

  return { request, expect, list, one };
}

// Rock's own error text, cut short. It names fields and rules.
function describe(body) {
  const text = typeof body === "string" ? body : (body?.Message ?? body?.message ?? "");
  return String(text).replace(/\s+/g, " ").trim().slice(0, 300);
}
