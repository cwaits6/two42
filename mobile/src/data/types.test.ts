import { join, relative } from "path";
import { readFileSync } from "fs";
import ts from "typescript";

const MOBILE = join(__dirname, "types.ts");
const REPO = join(__dirname, "..", "..", "..");
const WEB = join(REPO, "lib", "types.ts");
const COMMENTS = join(REPO, "lib", "prayer", "comments.ts");

/**
 * App shapes read off the wire under their own name: the web type they mirror, the file that
 * holds it when that is not lib/types.ts, and the fields the app fills itself.
 */
const ALIASES: Record<string, { owner: string; file?: string; appFields: string[] }> = {
  OwnProfile: { owner: "Profile", appFields: [] },
  DirectoryPerson: { owner: "DirectoryProfile", appFields: [] },
  OwnHousehold: { owner: "FamilyUnit", appFields: ["people", "canEdit", "phoneOwner"] },
  DirectoryHousehold: { owner: "FamilyDirectoryFull", appFields: ["people"] },
  DirectoryHouseholdFull: { owner: "FamilyDirectoryFull", appFields: ["people"] },
  // The add-person form never adds a household's primary, so the app narrows relationship below the web's.
  NewHouseholdPerson: { owner: "FamilyMember", appFields: ["relationship"] },
  PrayerComment: { owner: "PrayerCommentView", file: COMMENTS, appFields: [] },
  NewPrayerComment: { owner: "NewPrayerComment", file: COMMENTS, appFields: [] },
  PostedPrayerComment: { owner: "PostedPrayerComment", file: COMMENTS, appFields: [] },
  ManagedAnnouncement: { owner: "Announcement", appFields: [] },
  AnnouncementInput: { owner: "Announcement", appFields: [] },
};

/**
 * The prayer route's answer, which the app reads as PrayerBoard. The route and the board it reads import
 * server code, so their types are read from the source text instead of being loaded into the program.
 */
const PRAYER_WALL = {
  mine: "PrayerBoard",
  route: "app/g/[groupId]/prayer/requests/route.ts",
  board: "lib/prayer/board.ts",
  /** The web's name for a type the app holds under another. */
  renamed: { PrayerCommentView: "PrayerComment" } as Record<string, string>,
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
  PrayerTeam: "read field by field from teams for New request's audience choice, as the web's prayer page reads it",
  DirectoryRead: "assembled from the directory views, the member's group rosters and the organizations row",
  MemberSearchResult: "the web app's member search response, its signed photo link dropped",
};

const program = ts.createProgram([MOBILE, WEB, COMMENTS], {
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

/** The path a workflow's `paths:` filter lists for a file: a "[param]" folder would read as a set of characters, so it is "*". */
const workflowPath = (owner: string) => owner.replace(/\[[^\]/]+\]/g, "*");

function sourceOf(file: string): ts.SourceFile {
  return ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.ES2022, true);
}

/** An interface's members as written: name, whether optional, and type text with spacing collapsed. */
function writtenMembers(source: ts.SourceFile, name: string): [string, boolean, string][] {
  const found = source.statements.find(
    (statement): statement is ts.InterfaceDeclaration => ts.isInterfaceDeclaration(statement) && statement.name.text === name,
  );
  if (!found) throw new Error(`${name} is not an interface in ${source.fileName}`);
  return found.members.map((member) => {
    if (!ts.isPropertySignature(member) || !member.type) throw new Error(`${name} has a member that is not a typed property`);
    return [member.name.getText(source), member.questionToken !== undefined, member.type.getText(source).replace(/\s+/g, " ")];
  });
}

/** A type alias's right-hand side as written. */
function writtenAlias(source: ts.SourceFile, name: string): string {
  const found = source.statements.find(
    (statement): statement is ts.TypeAliasDeclaration => ts.isTypeAliasDeclaration(statement) && statement.name.text === name,
  );
  if (!found) throw new Error(`${name} is not a type alias in ${source.fileName}`);
  return found.type.getText(source).replace(/\s+/g, " ");
}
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
    const unaccounted = [...mobile.keys()].filter(
      (name) => !web.has(name) && !ALIASES[name] && !APP_ONLY[name] && name !== PRAYER_WALL.mine,
    );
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
      const theirs = (ALIASES[name].file ? exportsOf(ALIASES[name].file) : web).get(owner);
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
    expect(owners).toEqual(expect.arrayContaining(["lib/types.ts", "lib/prayer/requests.ts", "lib/prayer/comments.ts"]));
    expect(owners.filter((owner) => workflow.split(`- "${owner}"`).length !== 3)).toEqual([]);
  });

  it("PrayerBoard matches the prayer route's PrayerWall", () => {
    const threads = writtenAlias(sourceOf(join(REPO, PRAYER_WALL.board)), "PrayerThreads");
    const asTheAppNamesIt = (type: string) =>
      Object.entries({ PrayerThreads: threads, ...PRAYER_WALL.renamed }).reduce(
        (text, [theirs, mine]) => text.replace(new RegExp(`\\b${theirs}\\b`, "g"), mine),
        type,
      );
    const theirs = writtenMembers(sourceOf(join(REPO, PRAYER_WALL.route)), "PrayerWall").map(
      ([name, isOptional, type]) => [name, isOptional, asTheAppNamesIt(type)],
    );
    expect(theirs.length).toBeGreaterThan(0);
    expect(writtenMembers(sourceOf(MOBILE), PRAYER_WALL.mine)).toEqual(theirs);
    // Each type PrayerBoard names is itself bound to the web's above.
    expect(shared).toContain("PrayerWallRow");
    expect(ALIASES.PrayerComment.owner).toBe("PrayerCommentView");
  });

  it("runs the mobile checks when the prayer route's types change", () => {
    const workflow = readFileSync(join(REPO, ".github/workflows/mobile.yml"), "utf8");
    for (const owner of [PRAYER_WALL.route, PRAYER_WALL.board]) {
      expect([owner, workflow.split(`- "${workflowPath(owner)}"`).length]).toEqual([owner, 3]);
    }
  });
});
