import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

// "You're signed up", "You're serving" and "is open again" go by email alone:
// the first two carry a calendar file, and all three answer something a person
// just did. They are sent from lib/serving/server.ts.

const ROOT = process.cwd();
const PUSH_MODULES = ["supabase/functions/_shared/expo-push.ts", "supabase/functions/_shared/push-first.ts", "lib/notifications/pushFirst.ts"];

function fileOf(base: string): string | null {
  for (const path of [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts"), join(base, "index.tsx")]) {
    if (existsSync(path) && /\.tsx?$/.test(path)) return path;
  }
  return null;
}

/** Every source file reached from `entry` through relative and `@/` imports, as paths from the repo root. */
function reachedFrom(entry: string): Set<string> {
  const seen = new Set<string>();
  const queue = [resolve(ROOT, entry)];
  while (queue.length > 0) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const source = readFileSync(file, "utf8");
    for (const [, specifier] of source.matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)) {
      const base = specifier.startsWith("@/")
        ? join(ROOT, specifier.slice(2))
        : specifier.startsWith(".")
          ? resolve(dirname(file), specifier)
          : null;
      const next = base && fileOf(base);
      if (next) queue.push(next);
    }
  }
  return new Set([...seen].map((file) => file.slice(ROOT.length + 1)));
}

describe("the serving emails a person's own action sends", () => {
  const reached = reachedFrom("lib/serving/server.ts");

  it("come from a module that sends all three", () => {
    const source = readFileSync(join(ROOT, "lib/serving/server.ts"), "utf8");
    for (const send of ["sendServingConfirmationEmail(", "sendServingAssignedEmail(", "sendServingCancelNoticeEmail("]) {
      expect(source).toContain(send);
    }
    expect(reached).toContain("lib/email/serving.ts");
  });

  it("reach no code that sends a push", () => {
    expect(PUSH_MODULES.filter((path) => reached.has(path))).toEqual([]);
  });

  it("would be caught reaching it: the open dates a leader sends do", () => {
    const broadcast = reachedFrom("app/api/serving/broadcast/route.ts");
    expect(PUSH_MODULES.filter((path) => broadcast.has(path))).toEqual(PUSH_MODULES);
  });
});
