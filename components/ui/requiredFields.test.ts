import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(__dirname, "../..");

function sources(dir: string): string[] {
  return readdirSync(join(root, dir), { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile() && e.name.endsWith(".tsx") && !e.name.includes(".test."))
    .map((e) => join(e.parentPath, e.name));
}

const label = join(root, "components/ui/label.tsx");
const files = [...sources("app"), ...sources("components")].filter((f) => f !== label);

// A host's question on an event's answer says "Required" in words, since only Going needs it.
const REQUIRED_WORD = /<RequiredNote\b/;
const REQUIRED_MARK = /<Label\b[^>]*\srequired\b|<RequiredMark\b/;

// A form often takes its fields from a sibling component, so the mark may
// live one import away from the legend.
function localImports(file: string, text: string): string[] {
  return [...text.matchAll(/from "((?:\.\.?|@)\/[^"]+)"/g)]
    .map(([, spec]) =>
      spec.startsWith("@/") ? join(root, spec.slice(2)) : resolve(dirname(file), spec),
    )
    .map((base) => `${base}.tsx`)
    .filter(existsSync);
}

describe("required field convention", () => {
  it("no form labels a field (optional)", () => {
    const offenders = files.filter((f) => /\(optional\)/i.test(readFileSync(f, "utf8")));
    expect(offenders.map((f) => relative(root, f))).toEqual([]);
  });

  it("shows a mark on every form whose control is announced as required", () => {
    const offenders = files.filter((f) => {
      const text = readFileSync(f, "utf8");
      return /aria-required=/.test(text) && !REQUIRED_MARK.test(text) && !REQUIRED_WORD.test(text);
    });
    expect(offenders.map((f) => relative(root, f))).toEqual([]);
  });

  it("shows the legend only on a form with a required field", () => {
    const offenders = files.filter((f) => {
      const text = readFileSync(f, "utf8");
      if (!/<RequiredLegend\b/.test(text)) return false;
      if (REQUIRED_MARK.test(text)) return false;
      return !localImports(f, text).some((dep) => REQUIRED_MARK.test(readFileSync(dep, "utf8")));
    });
    expect(offenders.map((f) => relative(root, f))).toEqual([]);
  });

  it("puts the legend on every form with a required field", () => {
    const withLegend = files.filter((f) => /<RequiredLegend\b/.test(readFileSync(f, "utf8")));
    const covered = new Set(
      withLegend.flatMap((f) => [f, ...localImports(f, readFileSync(f, "utf8"))]),
    );
    const offenders = files.filter(
      (f) => REQUIRED_MARK.test(readFileSync(f, "utf8")) && !covered.has(f),
    );
    expect(offenders.map((f) => relative(root, f))).toEqual([]);
  });
});
