// Test support: when the mobile workflow starts, read from its triggers.
import { readFileSync } from "fs";
import { join } from "path";

const WORKFLOW = join(__dirname, "..", "..", ".github", "workflows", "mobile.yml");

const workflow = () => readFileSync(WORKFLOW, "utf8");

/** Each `paths:` list in the workflow, in order. Only a push to main has one. */
export function watchedPathLists(): string[][] {
  const lists = workflow().matchAll(/^ {4}paths:\n((?: {6}- "[^"\n]+"\n)+)/gm);
  return [...lists].map(([, entries]) => [...entries.matchAll(/- "([^"]+)"/g)].map(([, entry]) => entry));
}

/**
 * Whether every pull request into main starts the workflow: its Linux checks are required, and a
 * required check that never starts would hold a pull request forever.
 */
export function startsOnEveryPullRequest(): boolean {
  const trigger = /^ {2}pull_request:\n((?: {4}.*\n)+)/m.exec(workflow())?.[1];
  return trigger !== undefined && !/^ {4}paths(?:-ignore)?:/m.test(trigger);
}

/** Whether a list names the path, or lists a folder above it whole as `folder/**`. */
const watches = (list: string[], path: string) =>
  list.some((entry) => (entry.endsWith("/**") ? path.startsWith(entry.slice(0, -2)) : entry === path));

/**
 * The paths, from the repository root, whose change would not start the mobile checks: on a pull
 * request every change does, so this is the push to main's list. A file the app copies or compares
 * itself with needs no line of its own in the workflow while its folder is listed; one anywhere
 * else needs its folder added.
 */
export function unwatched(paths: string[]): string[] {
  const lists = watchedPathLists();
  if (!startsOnEveryPullRequest() || lists.length !== 1) return paths;
  return paths.filter((path) => !watches(lists[0], path));
}
