import { join, relative } from "path";
import { readFileSync } from "fs";
import ts from "typescript";

const MOBILE = join(__dirname, "types.ts");
const REPO = join(__dirname, "..", "..", "..");
const WEB = join(REPO, "lib", "types.ts");

/** App shapes read off the wire under their own name: the web type they mirror, and the fields the app fills itself. */
const ALIASES: Record<string, { owner: string; appFields: string[] }> = {
  OwnProfile: { owner: "Profile", appFields: [] },
  DirectoryPerson: { owner: "DirectoryProfile", appFields: ["groups"] },
  OwnHousehold: { owner: "FamilyUnit", appFields: ["people", "canEdit", "phoneOwner"] },
  DirectoryHousehold: { owner: "FamilyDirectoryFull", appFields: ["people"] },
  DirectoryHouseholdFull: { owner: "FamilyDirectoryFull", appFields: ["people"] },
  // The add-person form never adds a household's primary, so the app narrows relationship below the web's.
  NewHouseholdPerson: { owner: "FamilyMember", appFields: ["relationship"] },
};

/** Shapes with no web row to mirror, and why. */
const APP_ONLY: Record<string, string> = {
  Viewer: "assembled from the profile and organization reads",
  GroupMembership: "assembled from group_members and groups",
  ReplySummary: "counted from event replies",
  HouseholdPerson: "built field by field by householdPeople() from the people and listed-people reads of both household screens",
  ProfileUpdate: "derived from OwnProfile",
  HouseholdUpdate: "derived from OwnHousehold",
  PushSettings: "the push_devices switches, which the web app does not read",
  PrayerAudience: "compared through PrayerWallRow.audience",
  PrayerComment: "PrayerCommentView in lib/prayer/comments.ts as the prayer route sends it, read field by field by toPrayerBoard()",
  PrayerBoard: "the prayer route's answer, read by toPrayerBoard()",
  NewPrayerComment: "the comments route's POST body, which the route validates with parseNewComment()",
  DirectoryRead: "assembled from the directory views, the member's group rosters and the organizations row",
  MemberSearchResult: "the web app's member search response, its signed photo link dropped",
};

const program = ts.createProgram([MOBILE, WEB], {
  strict: true,
  noEmit: true,
  skipLibCheck: true,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  target: ts.ScriptTarget.ES2022,
  paths: { "@/*": [`${REPO}/*`] },
});
const checker = program.getTypeChecker();

function exportsOf(path: string): Map<string, ts.Symbol> {
  const file = program.getSourceFile(path);
  if (!file) throw new Error(`${path} did not load`);
  const module = checker.getSymbolAtLocation(file);
  return new Map(checker.getExportsOfModule(module!).map((symbol) => [symbol.name, symbol]));
}

const declared = (symbol: ts.Symbol) => checker.getDeclaredTypeOfSymbol(symbol);
const same = (a: ts.Type, b: ts.Type) => checker.isTypeAssignableTo(a, b) && checker.isTypeAssignableTo(b, a);
const optional = (symbol: ts.Symbol) => (symbol.flags & ts.SymbolFlags.Optional) !== 0;

function mismatches(mine: ts.Type, theirs: ts.Type, appFields: string[] = []): string[] {
  if (!mine.isClassOrInterface()) return same(mine, theirs) ? [] : ["types differ"];
  return checker.getPropertiesOfType(mine).flatMap((property) => {
    if (appFields.includes(property.name)) return [];
    const counterpart = theirs.getProperty(property.name);
    if (!counterpart) return [`${property.name} is missing`];
    if (optional(property) !== optional(counterpart)) return [`${property.name} differs in being optional`];
    const a = checker.getTypeOfSymbol(property);
    const b = checker.getTypeOfSymbol(counterpart);
    return same(a, b) ? [] : [`${property.name}: ${checker.typeToString(a)} vs ${checker.typeToString(b)}`];
  });
}

const mobile = exportsOf(MOBILE);
const web = exportsOf(WEB);
const shared = [...mobile.keys()].filter((name) => web.has(name));

describe("row shapes copied from the web app's lib/types.ts", () => {
  it("loads the web types without errors", () => {
    const errors = ts.getPreEmitDiagnostics(program, program.getSourceFile(WEB));
    expect(errors.map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n"))).toEqual([]);
  });

  it("shares the row shapes the app relies on", () => {
    expect(shared).toEqual(
      expect.arrayContaining([
        "UserRole",
        "RsvpStatus",
        "EventCalendar",
        "Event",
        "Rsvp",
        "Announcement",
        "PrayerWallRow",
      ]),
    );
  });

  it("accounts for every shape the app exports as shared, mirrored or app-only", () => {
    const unaccounted = [...mobile.keys()].filter((name) => !web.has(name) && !ALIASES[name] && !APP_ONLY[name]);
    expect(unaccounted).toEqual([]);
    expect(Object.keys(APP_ONLY).filter((name) => web.has(name) || !mobile.has(name))).toEqual([]);
    expect(Object.keys(ALIASES).filter((name) => web.has(name) || !mobile.has(name))).toEqual([]);
  });

  it.each(shared)("%s matches the web app's", (name) => {
    expect(mismatches(declared(mobile.get(name)!), declared(web.get(name)!))).toEqual([]);
  });

  it.each(Object.entries(ALIASES).map(([name, { owner, appFields }]) => [name, owner, appFields] as const))(
    "%s matches the web app's %s",
    (name, owner, appFields) => {
      const theirs = web.get(owner);
      expect(theirs).toBeDefined();
      const mine = declared(mobile.get(name)!);
      expect(mine.isClassOrInterface()).toBe(true);
      expect(appFields.filter((field) => !mine.getProperty(field))).toEqual([]);
      expect(mismatches(mine, declared(theirs!), appFields)).toEqual([]);
    },
  );

  it("runs the mobile checks when any file the web types load changes", () => {
    const workflow = readFileSync(join(REPO, ".github/workflows/mobile.yml"), "utf8");
    const owners = program
      .getSourceFiles()
      .map((file) => relative(REPO, file.fileName))
      .filter((path) => !path.startsWith("..") && !path.startsWith("mobile/") && !path.includes("node_modules"));
    expect(owners).toEqual(expect.arrayContaining(["lib/types.ts", "lib/prayer/requests.ts"]));
    expect(owners.filter((owner) => workflow.split(`- "${owner}"`).length !== 3)).toEqual([]);
  });
});
