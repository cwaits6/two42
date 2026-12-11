// Where the fake church records server lives and what a spec connects to it
// with. Kept free of anything only an ES module can do, because the Playwright
// config and the specs load it through Playwright's own loader. Paths are from
// the repository root, where the suite and the server are both started.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

// Before the ports are read, so the Playwright config, the specs and the
// servers it starts agree on a port set in .env.local. A variable already set wins.
if (existsSync(".env.local")) process.loadEnvFile(".env.local");

/** A reserved name no public DNS answers; the app reaches it on loopback only in a test run. */
export const FAKE_DOMAIN = "records-fake.test";
export const FAKE_PORT = Number(process.env.E2E_RECORDS_PORT ?? 54390);
/** Where the suite runs the refresh function, beside the fake. */
export const REFRESH_PORT = Number(process.env.E2E_REFRESH_PORT ?? 54392);
export const fakeHost = (provider) => `${provider}.${FAKE_DOMAIN}`;
export const fakeAddress = (provider) => `https://${fakeHost(provider)}:${FAKE_PORT}`;

/**
 * The keys a spec connects with. They are made up here and open nothing: the
 * recordings carry no key, only which of the two each reply was given to.
 */
export const FAKE_KEYS = { read: "two42-e2e-fake-read-key", write: "two42-e2e-fake-write-key" };

/** The certificate, its authority and the journal; ignored by git. */
export const STATE_DIR = resolve("e2e", ".auth", "records-fake");
export const CA_FILE = join(STATE_DIR, "ca.pem");
export const JOURNAL_FILE = join(STATE_DIR, "journal.jsonl");
export const CERT_FILE = join(STATE_DIR, "cert.pem");
export const KEY_FILE = join(STATE_DIR, "key.pem");

const openssl = (args, cwd) => execFileSync("openssl", args, { cwd, stdio: ["ignore", "pipe", "pipe"] });

function certificateIsFresh() {
  if (![CA_FILE, CERT_FILE, KEY_FILE].every((file) => existsSync(file))) return false;
  try {
    openssl(["x509", "-checkend", "86400", "-noout", "-in", CERT_FILE]);
    openssl(["verify", "-CAfile", CA_FILE, CERT_FILE]);
    return true;
  } catch {
    return false;
  }
}

/**
 * Makes a throwaway certificate authority and a certificate for the fake's
 * host names, unless one made in the last days is there. The app and the
 * refresh function trust the authority through NODE_EXTRA_CA_CERTS and
 * DENO_CERT, so their TLS check stays on. Returns the authority's path.
 */
export function ensureCertificate() {
  if (certificateIsFresh()) return CA_FILE;
  mkdirSync(STATE_DIR, { recursive: true });
  const work = mkdtempSync(join(STATE_DIR, "make-"));
  try {
    openssl(["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", "ca-key.pem", "-out", "ca.pem", "-days", "7",
      "-subj", "/CN=two42 e2e records fake"], work);
    openssl(["req", "-newkey", "rsa:2048", "-nodes", "-keyout", "key.pem", "-out", "cert.csr", "-subj", `/CN=${FAKE_DOMAIN}`], work);
    writeFileSync(
      join(work, "ext.cnf"),
      [`subjectAltName=DNS:${FAKE_DOMAIN},DNS:*.${FAKE_DOMAIN}`, "basicConstraints=CA:FALSE",
        "keyUsage=digitalSignature,keyEncipherment", "extendedKeyUsage=serverAuth", ""].join("\n"),
    );
    openssl(["x509", "-req", "-in", "cert.csr", "-CA", "ca.pem", "-CAkey", "ca-key.pem", "-CAcreateserial",
      "-out", "cert.pem", "-days", "7", "-extfile", "ext.cnf"], work);
    // The authority's key is dropped with the folder, so nothing else can be signed by it.
    for (const [from, to] of [["key.pem", KEY_FILE], ["cert.pem", CERT_FILE], ["ca.pem", CA_FILE]]) renameSync(join(work, from), to);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  return CA_FILE;
}

