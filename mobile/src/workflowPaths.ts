// Test support: the paths that start the mobile workflow, read from its two `paths:` lists.
import { readFileSync } from "fs";
import { join } from "path";

const WORKFLOW = join(__dirname, "..", "..", ".github", "workflows", "mobile.yml");

/** Each `paths:` list in the workflow, in order: a pull request's, then a push to main's. */
export function watchedPathLists(): string[][] {
  const lists = readFileSync(WORKFLOW, "utf8").matchAll(/^ {4}paths:\n((?: {6}- "[^"\n]+"\n)+)/gm);
  return [...lists].map(([, entries]) => [...entries.matchAll(/- "([^"]+)"/g)].map(([, entry]) => entry));
}

/** Whether a list names the path, or lists a folder above it whole as `folder/**`. */
const watches = (list: string[], path: string) =>
  list.some((entry) => (entry.endsWith("/**") ? path.startsWith(entry.slice(0, -2)) : entry === path));

/**
 * The paths, from the repository root, whose change would not start the mobile checks. A file the
 * app copies or compares itself with needs no line of its own in the workflow while its folder is
 * listed; one anywhere else needs its folder added to both lists.
 */
export function unwatched(paths: string[]): string[] {
  const lists = watchedPathLists();
  return paths.filter((path) => lists.length !== 2 || !lists.every((list) => watches(list, path)));
}
