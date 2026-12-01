import { readdirSync, readFileSync } from "fs";
import { pathToFileURL } from "url";

const SRC = new URL("../", pathToFileURL(`${__dirname}/`));
const REPO = new URL("../../", SRC);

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

/** Every app source file under src/, relative to it. */
const sourceFiles = () =>
  readdirSync(SRC, { recursive: true, encoding: "utf8" }).filter(
    (path) => /\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path),
  );

/** The body with the header dropped and every import reduced to the module's file name. */
function normalised(text: string): string {
  return text
    .replace(HEADER, "")
    .replace(/from "(?:[^"]*\/)?([^"/]+?)(?:\.ts)?"/g, 'from "$1"');
}

const read = (path: string, base: URL) => readFileSync(new URL(path, base), "utf8");

describe("copies of web-app modules", () => {
  it("lists every file that says it is a copy, with the owner it names", () => {
    const declared = Object.fromEntries(
      sourceFiles().flatMap((path) => {
        const owner = HEADER.exec(read(path, SRC))?.[1];
        return owner ? [[path, owner]] : [];
      }),
    );
    expect(declared).toEqual({ ...COPIES, "data/profileColumns.ts": "lib/profileColumns.ts" });
  });

  it("runs the mobile checks when an owner changes", () => {
    const workflow = read(".github/workflows/mobile.yml", REPO);
    for (const owner of [...Object.values(COPIES), "lib/profileColumns.ts"]) {
      expect(workflow.split(`- "${owner}"`)).toHaveLength(3);
    }
  });

  it.each(Object.entries(COPIES))("%s matches %s", (copy, owner) => {
    expect(normalised(read(copy, SRC))).toBe(normalised(read(owner, REPO)));
  });

  it("reads the same profile columns as the web app", () => {
    const columns = (text: string) => /PROFILE_COLUMNS =\s*"([^"]+)"/.exec(text)?.[1];
    const web = columns(read("lib/profileColumns.ts", REPO));
    expect(web).toBeDefined();
    expect(columns(read("data/profileColumns.ts", SRC))).toBe(web);
  });
});
