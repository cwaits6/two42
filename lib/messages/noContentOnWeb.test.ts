import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Messages are read in the phone app only: no page, component or helper reads
// a message, a phone's keys or a report. lib/account/ is left out because a
// person's own data download is built there on the server, not shown in a page.
const OFF_LIMITS = ["mls_messages", "mls_message_senders", "key_packages", "devices", "reported_messages"];

// A report is the one readable copy of a message, sent by the reporter for the
// people who review it; these are the only files that may read it.
const REPORT_READERS = ["app/api/messages/reports/route.ts", "lib/messages/reports.ts"];

const files = execFileSync("git", ["ls-files", "app", "components", "lib"], { encoding: "utf8" })
  .split("\n")
  .filter((file) => /\.(ts|tsx)$/.test(file) && !file.startsWith("lib/account/"));

describe("Messages on the web", () => {
  it.each(OFF_LIMITS)("reads nothing from %s", (name) => {
    const reads = (file: string) =>
      [...readFileSync(file, "utf8").matchAll(/\.from\(\s*["'`](\w+)["'`]/g)].some((match) => match[1] === name);
    const allowed = name === "reported_messages" ? REPORT_READERS : [];
    expect(files.filter((file) => reads(file) && !allowed.includes(file))).toEqual([]);
  });

  it("asks conversation_list() for its counts only", () => {
    const callers = files.filter((file) => !/\.test\.tsx?$/.test(file) && readFileSync(file, "utf8").includes('rpc("conversation_list")'));
    expect(callers).toEqual(["lib/messages/web.ts"]);
    expect(readFileSync("lib/messages/web.ts", "utf8")).toContain(
      'rpc("conversation_list").select("last_seq, last_read_seq, muted")',
    );
  });
});
