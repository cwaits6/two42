import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

const text = readFileSync(
  new URL("../../.github/workflows/mobile-expo-versions.yml", import.meta.url),
  "utf8",
);
const workflow = parse(text);
const { prepare, "pull-request": pullRequest } = workflow.jobs;
const mobile = parse(
  readFileSync(new URL("../../.github/workflows/mobile.yml", import.meta.url), "utf8"),
);
const usesOf = (job) => job.steps.map((s) => s.uses).filter(Boolean);
const runsOf = (job) => job.steps.map((s) => s.run).filter(Boolean);

describe("the weekly Expo versions workflow", () => {
  it("runs each week and by hand, and for nothing else", () => {
    expect(Object.keys(workflow.on).sort()).toEqual(["schedule", "workflow_dispatch"]);
    expect(workflow.on.schedule).toHaveLength(1);
    expect(workflow.on.schedule[0].cron.split(" ").slice(2, 4)).toEqual(["*", "*"]);
    expect(workflow.on.schedule[0].cron.split(" ")[4]).toMatch(/^[0-6]$/);
  });

  it("has two jobs, both only on main, with no permission by default", () => {
    expect(Object.keys(workflow.jobs)).toEqual(["prepare", "pull-request"]);
    expect(workflow.permissions).toEqual({});
    for (const job of [prepare, pullRequest]) {
      expect(job.if).toBe("github.ref == 'refs/heads/main'");
    }
  });

  it("pins every action to a commit", () => {
    for (const uses of [...usesOf(prepare), ...usesOf(pullRequest)]) {
      expect(uses).toMatch(/^[\w-]+\/[\w-]+@[0-9a-f]{40}$/);
    }
  });

  it("gives the job that runs package code no secret and no write access", () => {
    expect(prepare.permissions).toEqual({ contents: "read" });
    expect(JSON.stringify(prepare)).not.toMatch(/secrets\./);
    expect(runsOf(prepare)).toEqual(["node scripts/ci/expo-versions-prepare.mjs"]);
  });

  it("runs no package code in the job that has the bot's token", () => {
    expect(pullRequest.permissions).toEqual({});
    expect(runsOf(pullRequest)).toEqual(["node scripts/ci/expo-versions-pr.mjs"]);
    expect(usesOf(pullRequest).map((u) => u.split("@")[0])).toEqual([
      "actions/download-artifact",
      "actions/checkout",
      "actions/create-github-app-token",
    ]);
    const checkout = pullRequest.steps.find((s) => s.uses?.startsWith("actions/checkout@"));
    expect(checkout.with).toEqual({
      ref: "${{ github.sha }}",
      "persist-credentials": false,
      "sparse-checkout": "scripts/ci",
    });
    const imports = [...readFileSync(new URL("./expo-versions-pr.mjs", import.meta.url), "utf8").matchAll(/from "([^"]+)"/g)];
    expect(imports.length).toBeGreaterThan(0);
    for (const [, source] of imports) expect(source).toMatch(/^node:/);
  });

  it("skips the token job when the first job fails, so nothing is committed", () => {
    expect(pullRequest.needs).toBe("prepare");
    expect(pullRequest.if).not.toMatch(/always\(\)|cancelled\(\)|failure\(\)/);
    for (const step of prepare.steps) expect(step["continue-on-error"]).toBeUndefined();
  });

  it("commits for the release bot on the one branch, and never merges", () => {
    const step = pullRequest.steps.at(-1);
    expect(step.env.BOT_LOGIN).toBe("cwaits6-release-bot[bot]");
    expect(step.env.BRANCH).toBe("chore/expo-supported-versions");
    expect(step.env.BASE_SHA).toBe("${{ github.sha }}");
    expect(step.env.RUN_ATTEMPT).toBe("${{ github.run_attempt }}");
    expect(text).not.toMatch(/gh pr merge|--auto|enablePullRequestAutoMerge|automerge/i);
  });

  // A pull request opened with GITHUB_TOKEN starts no workflow, and a commit
  // made with it is not signed for the bot.
  it("opens the pull request with the release bot's App token", () => {
    const token = pullRequest.steps.find((s) => s.uses?.startsWith("actions/create-github-app-token@"));
    expect(token.with).toEqual({
      "client-id": "${{ secrets.APP_CLIENT_ID }}",
      "private-key": "${{ secrets.APP_PRIVATE_KEY }}",
    });
    expect(pullRequest.steps.at(-1).env.GH_TOKEN).toBe(`\${{ steps.${token.id}.outputs.token }}`);
    expect(text).not.toMatch(/GITHUB_TOKEN\s*}}|github\.token/);
  });

  it("gives the required phone app check nothing that keeps it off the bot's pull request", () => {
    const trigger = mobile.on.pull_request;
    expect(trigger.branches).toEqual(["main"]);
    // A new pull request is "opened"; a remade branch is "synchronize".
    expect(trigger.types).toEqual(expect.arrayContaining(["opened", "synchronize"]));
    for (const filter of ["paths", "paths-ignore", "branches-ignore"]) {
      expect(trigger[filter]).toBeUndefined();
    }
    const { checks } = mobile.jobs;
    expect(checks.name).toBe("Mobile type check, lint, tests and bundle");
    expect(checks.if).not.toMatch(/actor|\[bot\]|head_ref|user\.login|user\.type/);
  });
});
