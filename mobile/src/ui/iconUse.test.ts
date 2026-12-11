import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";

const MOBILE = join(__dirname, "../..");
const SRC = join(MOBILE, "src");
const ICON = "ui/Icon.tsx";

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

/** Where a file names a platform's symbol itself instead of going through the icon component. */
function directUses(path: string, text: string): string[] {
  const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, path.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found: string[] = [];
  const at = (node: ts.Node, what: string) => found.push(`${path}:${file.getLineAndCharacterOfPosition(node.getStart()).line + 1} ${what}`);
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const from = node.moduleSpecifier.text;
      if (from === "expo-symbols" || from === "sf-symbols-typescript") at(node, `imports ${from}`);
    }
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText();
      for (const attribute of node.attributes.properties) {
        if (!ts.isJsxAttribute(attribute)) continue;
        const name = attribute.name.getText();
        const value = attribute.initializer?.getText() ?? "";
        // The router takes symbol names with no import, where lint can't see them.
        if (tag.startsWith("NativeTabs.") && ["sf", "md", "drawable", "xcasset"].includes(name)) at(attribute, `${tag} ${name}=`);
        if (tag.startsWith("Stack.Toolbar.") && name === "icon" && !/^\{toolbarIcon\(/.test(value)) at(attribute, `${tag} icon=`);
        if (tag === "Stack.Toolbar.Icon" && ["sf", "md", "xcasset"].includes(name)) at(attribute, `${tag} ${name}=`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

it("names a platform's symbol only in the icon component", () => {
  const found = sources(SRC)
    .map((path) => relative(SRC, path))
    .filter((path) => path !== ICON)
    .flatMap((path) => directUses(path, readFileSync(join(SRC, path), "utf8")));
  expect(found).toEqual([]);
});

it("catches each way a screen could name a symbol itself", () => {
  const screen = `
    import { SymbolView } from "expo-symbols";
    import type { SFSymbol } from "sf-symbols-typescript";
    const a = <Stack.Toolbar.Button icon="plus" />;
    const b = <Stack.Toolbar.MenuAction icon={toolbarIcon("edit")} />;
    const c = <NativeTabs.Trigger.Icon sf="calendar" />;
    const d = <NativeTabs.Trigger.Icon {...tabIcon("calendar")} />;
  `;
  expect(directUses("screen.tsx", screen)).toEqual([
    "screen.tsx:2 imports expo-symbols",
    "screen.tsx:3 imports sf-symbols-typescript",
    "screen.tsx:4 Stack.Toolbar.Button icon=",
    "screen.tsx:6 NativeTabs.Trigger.Icon sf=",
  ]);
});

describe("lint", () => {
  // ESLint loads its config with a dynamic import, which jest's module loader refuses, so it runs as the command does.
  const restricted = (path: string): string[] => {
    const run = spawnSync(process.execPath, [join(MOBILE, "node_modules/eslint/bin/eslint.js"), "--stdin", "--stdin-filename", path, "--format", "json"], {
      cwd: MOBILE,
      input: 'import { SymbolView } from "expo-symbols";\nexport const held = SymbolView;\n',
      encoding: "utf8",
    });
    const [result] = JSON.parse(run.stdout) as { messages: { ruleId: string | null; message: string }[] }[];
    return result.messages.filter((message) => message.ruleId === "no-restricted-imports").map((message) => message.message);
  };

  it("refuses an expo-symbols import in a screen", () => {
    expect(restricted("src/screens/NewScreen.tsx")).toEqual([expect.stringContaining("@/ui/Icon")]);
  }, 60_000);

  it("allows it in the icon component", () => {
    expect(restricted("src/ui/Icon.tsx")).toEqual([]);
  }, 60_000);
});
