#!/usr/bin/env node
// Opens the sign-in page of a Vercel deployment in a real browser and fails
// unless the page starts: its scripts run and React takes over the form.
// `next start` hides faults that show only on Vercel, so the browser tests
// can't stand in for this.
//
// A deployment that is not live yet sits behind Vercel Authentication, so each
// request the page makes to it is answered through `vercel curl`, which can
// reach it. The headers come through too, so the browser enforces the page's
// Content-Security-Policy as it would for a visitor.
//
// Usage: site-starts.mjs https://<deployment>.vercel.app
// Reads VERCEL_TOKEN when it is set; otherwise the Vercel CLI's own sign-in.
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const START_TIMEOUT_MS = 60_000;

/** The status and headers in curl's -D output: the last response, when there were several. */
export function parseHeaders(dump) {
  const [first, ...lines] = dump.trim().split(/\r?\n\r?\n/).at(-1).split(/\r?\n/);
  const headers = {};
  for (const line of lines) {
    const at = line.indexOf(":");
    if (at < 1) continue;
    const name = line.slice(0, at).trim().toLowerCase();
    // curl has already unpacked the body, so these no longer describe it.
    if (["content-encoding", "content-length", "transfer-encoding"].includes(name)) continue;
    headers[name] = line.slice(at + 1).trim();
  }
  return { status: Number(first.split(" ")[1]), headers };
}

/** Why the page counts as not started, or null when it started. */
export function verdict({ status, started, blocked }) {
  if (status !== 200) return `The sign-in page answered ${status}.`;
  if (blocked.length > 0) return `The browser blocked ${blocked.length} of the page's own scripts or requests.`;
  if (!started) return "The sign-in page loaded, but its scripts never started.";
  return null;
}

async function fetchThroughVercel(deployment, target, dir, n) {
  const head = path.join(dir, `${n}.head`);
  const body = path.join(dir, `${n}.body`);
  const token = process.env.VERCEL_TOKEN ? ["--token", process.env.VERCEL_TOKEN] : [];
  await run("vercel", [
    "curl", target, "--deployment", deployment, ...token,
    "--", "--silent", "--show-error", "--compressed", "--max-time", "30", "-D", head, "-o", body,
  ]);
  return { ...parseHeaders(await readFile(head, "utf8")), body: await readFile(body) };
}

async function check(deployment) {
  const { chromium } = await import("@playwright/test");
  const dir = await mkdtemp(path.join(tmpdir(), "site-starts-"));
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const blocked = [];
    page.on("console", (message) => {
      if (message.type() === "error" && /Content Security Policy/i.test(message.text())) blocked.push(message.text());
    });
    let n = 0;
    let done = false;
    await page.route(`${deployment}/**`, async (route) => {
      const { pathname, search } = new URL(route.request().url());
      try {
        await route.fulfill(await fetchThroughVercel(deployment, pathname + search, dir, (n += 1)));
      } catch {
        // Next fetches linked pages ahead of time, and those are cut off once the check is over.
        // Never print the error itself: the command line in it holds the token.
        if (!done) console.log(`Couldn't fetch ${pathname}`);
        await route.abort().catch(() => {});
      }
    });
    const response = await page.goto(`${deployment}/login`, { timeout: START_TIMEOUT_MS });
    const started = await page
      .waitForFunction(
        () => Object.keys(document.querySelector("form") ?? {}).some((key) => key.startsWith("__react")),
        undefined,
        { timeout: START_TIMEOUT_MS },
      )
      .then(() => true, () => false);
    // The page asks for more once it has started, and the browser may block that too.
    await page.waitForLoadState("networkidle", { timeout: START_TIMEOUT_MS }).catch(() => {});
    done = true;
    return verdict({ status: response?.status() ?? 0, started, blocked });
  } finally {
    await browser.close();
    await rm(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const deployment = process.argv[2]?.replace(/\/$/, "");
  if (!deployment || !/^https:\/\/[a-z0-9.-]+$/i.test(deployment)) {
    console.error("Usage: site-starts.mjs https://<deployment>");
    process.exit(2);
  }
  const problem = await check(deployment);
  if (problem) {
    console.log(`::error::${problem} ${deployment}`);
    process.exit(1);
  }
  console.log("The sign-in page starts.");
}
