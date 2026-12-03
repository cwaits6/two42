import { readdirSync, readFileSync } from "fs";
import { pathToFileURL } from "url";

const SRC = new URL("../", pathToFileURL(`${__dirname}/`));
const REPO = new URL("../../", SRC);

// Each hand copy of a web-app module and the file it copies. The copy may only
// differ in its header line and where its imports point.
const COPIES: Record<string, string> = {
  "shared/address-case.ts": "supabase/functions/_shared/address-case.ts",
  "shared/directoryScope.ts": "components/directory/scope.ts",
  "shared/birthday.ts": "components/profile/birthday.ts",
  "shared/grade.ts": "lib/grade.ts",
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
  "shared/storagePaths.ts": "lib/storagePaths.ts",
  "shared/zone.ts": "lib/time/zone.ts",
};

// Copies that hold only some of their owner's members; each member they hold must match.
const MEMBER_COPIES: Record<string, string> = {
  "log.ts": "lib/log/core.ts",
  "shared/avatarCrop.ts": "lib/avatarCrop.ts",
  "shared/celebrations.ts": "components/directory/celebrations.ts",
  "shared/directoryDates.ts": "components/directory/utils.ts",
  "shared/householdPeople.ts": "components/directory/householdPeople.ts",
  "shared/joining.ts": "lib/groups/joining.ts",
  "shared/recordsCopy.ts": "supabase/functions/_shared/records-copy.ts",
  "shared/recordsHouseholds.ts": "supabase/functions/_shared/records-households.ts",
  "shared/recordsLabels.ts": "lib/integrations/records/labels.ts",
};

// Owners whose paths .github/workflows/mobile.yml does not list yet: their copies are still compared on
// every mobile run, but a web-only change to them does not start one. Remove each once its path is listed.
const AWAITING_TRIGGER = new Set([
  "components/directory/scope.ts",
  "components/directory/celebrations.ts",
  "components/directory/utils.ts",
  "components/directory/householdPeople.ts",
  "lib/groups/joining.ts",
  "lib/avatarCrop.ts",
  "lib/grade.ts",
  "lib/integrations/records/labels.ts",
  "lib/storagePaths.ts",
  "supabase/functions/_shared/records-copy.ts",
  "supabase/functions/_shared/records-households.ts",
]);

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

/**
 * Each top-level declaration by name, without comment lines or `export`, since
 * the app may need a member its owner keeps to itself. The platform's
 * random source is the one expected difference: `crypto.` on the web, an
 * import from expo-crypto in the app.
 */
function members(text: string): Map<string, string> {
  const found = new Map<string, string>();
  const body = text
    .split("\n")
    .filter((line) => !/^\s*\/\//.test(line) && !/^import /.test(line))
    .join("\n")
    .replace(/\bcrypto\.getRandomValues/g, "getRandomValues");
  for (const block of body.split(/\n(?=(?:export )?(?:const|function|type|interface) )/)) {
    const name = /^(?:export )?(?:const|function|type|interface) (\w+)/.exec(block)?.[1];
    if (name) found.set(name, block.replace(/^export /, "").replace(/\n\/\*\*[\s\S]*?\*\/\s*$/, "").trim());
  }
  return found;
}

describe("copies of web-app modules", () => {
  it("lists every file that says it is a copy, with the owner it names", () => {
    const declared = Object.fromEntries(
      sourceFiles().flatMap((path) => {
        const owner = HEADER.exec(read(path, SRC))?.[1];
        return owner ? [[path, owner]] : [];
      }),
    );
    expect(declared).toEqual({ ...COPIES, ...MEMBER_COPIES, "data/profileColumns.ts": "lib/profileColumns.ts" });
  });

  it("runs the mobile checks when an owner changes", () => {
    const workflow = read(".github/workflows/mobile.yml", REPO);
    for (const owner of [...Object.values(COPIES), ...Object.values(MEMBER_COPIES), "lib/profileColumns.ts"]) {
      if (AWAITING_TRIGGER.has(owner)) continue;
      expect(workflow.split(`- "${owner}"`)).toHaveLength(3);
    }
  });

  it("lists an owner as awaiting its trigger only while mobile.yml lacks it", () => {
    const workflow = read(".github/workflows/mobile.yml", REPO);
    for (const owner of AWAITING_TRIGGER) expect([owner, workflow.split(`- "${owner}"`).length]).toEqual([owner, 1]);
  });

  it.each(Object.entries(COPIES))("%s matches %s", (copy, owner) => {
    expect(normalised(read(copy, SRC))).toBe(normalised(read(owner, REPO)));
  });

  it.each(Object.entries(MEMBER_COPIES))("every member of %s matches %s", (copy, owner) => {
    const web = members(read(owner, REPO));
    const app = members(read(copy, SRC));
    expect(app.size).toBeGreaterThan(0);
    for (const [name, text] of app) expect([name, text]).toEqual([name, web.get(name)]);
  });

  it("reads the same profile columns as the web app", () => {
    const columns = (text: string) => /PROFILE_COLUMNS =\s*"([^"]+)"/.exec(text)?.[1];
    const web = columns(read("lib/profileColumns.ts", REPO));
    expect(web).toBeDefined();
    expect(columns(read("data/profileColumns.ts", SRC))).toBe(web);
  });
});
