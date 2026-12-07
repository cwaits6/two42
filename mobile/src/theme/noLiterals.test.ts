import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const SRC = join(__dirname, "..");

// A group, team or label color is data a leader chose, the same in light and dark, not a theme color.
const DATA_COLORS = [
  "demo/backend.ts",
  "demo/directoryExtras.ts",
  "demo/people.ts",
  "demo/serving.ts",
  "screens/groupSettings/labelColor.ts",
  "shared/groups.ts",
  // The text colors a group color is checked against before it is saved.
  "shared/groupSettings.ts",
];

const LITERAL = /#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b|\b(?:rgb|hsl)a?\(/;

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

it("has no color value outside the theme: every screen reads a token", () => {
  const found = sources(SRC)
    .map((path) => relative(SRC, path))
    .filter((path) => !path.startsWith("theme/") && !DATA_COLORS.includes(path))
    .flatMap((path) =>
      readFileSync(join(SRC, path), "utf8")
        .split("\n")
        .flatMap((line, at) => (LITERAL.test(line) ? [`${path}:${at + 1}`] : [])),
    );
  expect(found).toEqual([]);
});
