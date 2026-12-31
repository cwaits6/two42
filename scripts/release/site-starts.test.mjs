import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseHeaders, verdict } from "./site-starts.mjs";

describe("parseHeaders", () => {
  it("keeps the policy the browser has to enforce", () => {
    const dump = "HTTP/2 200 \r\ncontent-type: text/html\r\ncontent-security-policy: script-src 'self'; img-src data:\r\n\r\n";
    expect(parseHeaders(dump)).toEqual({
      status: 200,
      headers: { "content-type": "text/html", "content-security-policy": "script-src 'self'; img-src data:" },
    });
  });

  it("reads the last response and drops what described the packed body", () => {
    const dump = "HTTP/2 307 \r\nlocation: /a\r\n\r\nHTTP/2 200 \r\ncontent-encoding: br\r\ncontent-length: 12\r\nx-a: b\r\n\r\n";
    expect(parseHeaders(dump)).toEqual({ status: 200, headers: { "x-a": "b" } });
  });
});

describe("verdict", () => {
  it("passes only a page that answered, started and had nothing blocked", () => {
    expect(verdict({ status: 200, started: true, blocked: [] })).toBeNull();
    expect(verdict({ status: 200, started: true, blocked: ["a"] })).toContain("blocked 1");
    expect(verdict({ status: 200, started: false, blocked: [] })).toContain("never started");
    expect(verdict({ status: 401, started: false, blocked: [] })).toContain("401");
  });
});

describe("the deploy workflows", () => {
  it.each([
    ["deploy-staging.yml", "alias"],
    ["deploy-release.yml", "promote"],
  ])("%s puts nothing live until the new app starts", (file, job) => {
    const workflow = readFileSync(`.github/workflows/${file}`, "utf8");
    const live = workflow.split(`\n  ${job}:\n`)[1].split(/\n {2}[a-z-]+:\n/)[0];
    expect(live).toMatch(/needs: \[.*\bstarts\b.*\]/);
  });

  // Its condition replaces GitHub's own "every needed job passed", so it has to name the check.
  it("a release goes live only when the check passed", () => {
    const workflow = readFileSync(".github/workflows/deploy-release.yml", "utf8");
    const condition = workflow.split("\n  promote:\n")[1].split("runs-on:")[0];
    expect(condition).toContain("&& needs.starts.result == 'success' &&");
  });
});
