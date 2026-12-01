import { readdirSync, readFileSync } from "fs";
import { join } from "path";

const SRC = join(__dirname, "..");
const REPO = join(SRC, "..", "..");

// Each hand copy of a web-app module and the file it copies. The copy may only
// differ in its header line and where its imports point.
const COPIES: Record<string, string> = {
  "shared/address-case.ts": "supabase/functions/_shared/address-case.ts",
  "shared/birthday.ts": "components/profile/birthday.ts",
  "shared/householdUpdates.ts": "app/api/household/householdUpdates.ts",
  "shared/meetings.ts": "lib/meetings.ts",
  "shared/name-case.ts": "supabase/functions/_shared/name-case.ts",
  "shared/nameField.ts": "lib/nameField.ts",
  "shared/names.ts": "lib/names.ts",
  "shared/prayer.ts": "lib/prayer.ts",
  "shared/recurrence.ts": "lib/recurrence.ts",
  "shared/replies.ts": "lib/events/replies.ts",
  "shared/sanitize.ts": "lib/sanitize.ts",
  "shared/signOutOtherSessions.ts": "lib/auth/signOutOtherSessions.ts",
  "shared/zone.ts": "lib/time/zone.ts",
};

const HEADER = /^\/\/ Copied from (\S+) in the web app; keep the two in step\.\n/;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

/** The body with the header dropped and every import reduced to the module's file name. */
function normalised(text: string): string {
  return text
    .replace(HEADER, "")
    .replace(/from "(?:[^"]*\/)?([^"/]+?)(?:\.ts)?"/g, 'from "$1"');
}

const read = (path: string) => readFileSync(path, "utf8");

describe("copies of web-app modules", () => {
  it("lists every file that says it is a copy, with the owner it names", () => {
    const declared = Object.fromEntries(
      sourceFiles(SRC).flatMap((path) => {
        const owner = HEADER.exec(read(path))?.[1];
        return owner ? [[path.slice(SRC.length + 1), owner]] : [];
      }),
    );
    expect(declared).toEqual({ ...COPIES, "data/profileColumns.ts": "lib/profileColumns.ts" });
  });

  it("runs the mobile checks when an owner changes", () => {
    const workflow = read(join(REPO, ".github/workflows/mobile.yml"));
    for (const owner of [...Object.values(COPIES), "lib/profileColumns.ts", "lib/types.ts"]) {
      expect(workflow.split(`- "${owner}"`)).toHaveLength(3);
    }
  });

  it.each(Object.entries(COPIES))("%s matches %s", (copy, owner) => {
    expect(normalised(read(join(SRC, copy)))).toBe(normalised(read(join(REPO, owner))));
  });

  it("reads the same profile columns as the web app", () => {
    const columns = (text: string) => /PROFILE_COLUMNS =\s*"([^"]+)"/.exec(text)?.[1];
    const web = columns(read(join(REPO, "lib/profileColumns.ts")));
    expect(web).toBeDefined();
    expect(columns(read(join(SRC, "data/profileColumns.ts")))).toBe(web);
  });
});
