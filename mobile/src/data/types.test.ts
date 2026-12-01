import { join } from "path";
import ts from "typescript";

const MOBILE = join(__dirname, "types.ts");
const REPO = join(__dirname, "..", "..", "..");
const WEB = join(REPO, "lib", "types.ts");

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
      expect.arrayContaining(["UserRole", "RsvpStatus", "EventCalendar", "Event", "Rsvp", "Announcement", "PrayerWallRow"]),
    );
  });

  it.each(shared)("%s matches the web app's", (name) => {
    const mine = declared(mobile.get(name)!);
    const theirs = declared(web.get(name)!);
    if (!mine.isClassOrInterface()) {
      expect(same(mine, theirs)).toBe(true);
      return;
    }
    const mismatched = checker.getPropertiesOfType(mine).flatMap((property) => {
      const counterpart = theirs.getProperty(property.name);
      if (!counterpart) return [`${property.name} is missing`];
      const a = checker.getTypeOfSymbol(property);
      const b = checker.getTypeOfSymbol(counterpart);
      return same(a, b) ? [] : [`${property.name}: ${checker.typeToString(a)} vs ${checker.typeToString(b)}`];
    });
    expect(mismatched).toEqual([]);
  });
});
