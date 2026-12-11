// A fake church records server for the Playwright suite. It answers each
// request with the reply a real provider gave to that same request, read from
// e2e/records-providers/<provider>/recordings/, and nothing else: a request no
// recording matches gets a 501 naming its method and path, and the spec that
// caused it fails on the journal entry.
//
// The provider is the first label of the host name (rock.records-fake.test),
// so a later provider adds a folder of recordings and no code here.
//
//   node e2e/records-providers/server.mjs
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:https";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CERT_FILE, ensureCertificate, FAKE_DOMAIN, FAKE_KEYS, FAKE_PORT, JOURNAL_FILE, KEY_FILE } from "./fake-config.mjs";
import { describeRequest, requestKey } from "./matching.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));

/** Every recording of every provider folder under `root`, by provider. */
export function loadRecordings(root = HERE) {
  const providers = new Map();
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const folder = join(root, entry.name, "recordings");
    if (!entry.isDirectory() || !existsSync(folder)) continue;
    const exchanges = [];
    for (const file of readdirSync(folder).filter((name) => name.endsWith(".json")).sort()) {
      const parsed = JSON.parse(readFileSync(join(folder, file), "utf8"));
      for (const exchange of parsed.exchanges ?? []) {
        exchanges.push({ ...exchange, name: `${file.replace(/\.json$/, "")}/${exchange.name}`, match: requestKey(exchange) });
      }
    }
    providers.set(entry.name, exchanges);
  }
  return providers;
}

function body(exchange) {
  if (exchange.base64 !== undefined) return Buffer.from(exchange.base64, "base64");
  if (exchange.json !== undefined) return Buffer.from(JSON.stringify(exchange.json));
  return Buffer.from(exchange.text ?? "");
}

/**
 * The reply to one request: `{ status, contentType, body, matched }`, where
 * `matched` is the recording's name, or null when nothing was recorded for it.
 * `key` is the Authorization-Token header sent, if any.
 */
export function answer(providers, { host, method, path, query, key }) {
  const [provider, ...rest] = host.split(":")[0].toLowerCase().split(".");
  const exchanges = rest.join(".") === FAKE_DOMAIN ? providers.get(provider) : undefined;
  const request = { method, path, query };
  const unmatched = {
    status: 501,
    contentType: "text/plain; charset=utf-8",
    body: Buffer.from(`No recording for ${describeRequest(request)}`),
    matched: null,
    provider: exchanges ? provider : null,
  };
  if (!exchanges) return unmatched;
  const role = key === undefined ? "none" : Object.keys(FAKE_KEYS).find((name) => FAKE_KEYS[name] === key) ?? "wrong";
  const match = requestKey(request);
  const found =
    role === "wrong"
      // What the provider answered a key it didn't know, whatever was asked.
      ? exchanges.find((e) => e.key === "wrong" && e.method === method && e.path === path) ?? exchanges.find((e) => e.key === "wrong")
      : exchanges.find((e) => e.key === role && e.match === match);
  if (!found) return unmatched;
  return { status: found.status, contentType: found.contentType, body: body(found), matched: found.name, provider };
}

/** Starts the fake on loopback and resolves once it listens. `log` gets one line per request. */
export function start({ port = FAKE_PORT, root = HERE, journal = JOURNAL_FILE, log = console.log } = {}) {
  ensureCertificate();
  const providers = loadRecordings(root);
  mkdirSync(dirname(journal), { recursive: true });
  writeFileSync(journal, "");
  const server = createServer({ key: readFileSync(KEY_FILE), cert: readFileSync(CERT_FILE) }, (req, res) => {
    const url = new URL(req.url ?? "/", "https://fake");
    if (url.pathname === "/__health") {
      res.writeHead(200, { "content-type": "text/plain" }).end("ok");
      return;
    }
    const request = { method: req.method ?? "GET", path: url.pathname, query: Object.fromEntries(url.searchParams) };
    const header = req.headers["authorization-token"];
    const reply = answer(providers, { ...request, host: req.headers.host ?? "", key: Array.isArray(header) ? header[0] : header });
    const line = describeRequest(request);
    const who = reply.provider ?? "unknown provider";
    log(reply.matched ? `records-fake ${who} ${line} -> ${reply.matched} (${reply.status})` : `records-fake UNMATCHED ${who} ${line}`);
    appendFileSync(journal, `${JSON.stringify({ provider: reply.provider, request: line, matched: reply.matched, status: reply.status })}\n`);
    req.resume();
    res.writeHead(reply.status, { "content-type": reply.contentType, "content-length": reply.body.length }).end(reply.body);
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}

// No top-level await: the Playwright config and the specs load this file with require().
if (import.meta.main) {
  const root = process.env.E2E_RECORDS_ROOT || HERE;
  start({ root }).then(() => {
    const counts = [...loadRecordings(root)].map(([provider, exchanges]) => `${provider}: ${exchanges.length}`).join(", ");
    console.log(`records-fake listening on 127.0.0.1:${FAKE_PORT} (${counts || "no recordings"})`);
  });
}
