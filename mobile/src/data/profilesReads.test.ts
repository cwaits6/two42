import { readdirSync, readFileSync } from "fs";
import { join } from "path";

import { PROFILE_COLUMNS } from "./profileColumns";

const SRC = join(__dirname, "..");

// A member's address is read only through get_own_email() or the directory,
// which honour hide_email; the profiles column grant leaves email out.
const FORBIDDEN = new Set(["email", "*"]);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

const columnList = (select: string) => select.split(",").map((column) => column.trim());

/** The column list of every select on a profiles query, or of an embedded profiles read. */
function profileSelects(text: string): string[] {
  const selects: string[] = [];
  for (const chain of text.split('.from("profiles")').slice(1)) {
    const next = chain.split(".from(")[0];
    const argument = /\.select\(\s*([^)]*?)\s*\)/.exec(next)?.[1];
    if (argument === undefined) continue;
    if (argument === "PROFILE_COLUMNS") selects.push(PROFILE_COLUMNS);
    else {
      const literal = /^["'`]([^"'`]*)["'`]$/.exec(argument)?.[1];
      if (literal === undefined) throw new Error(`profiles select this test can't read: ${argument}`);
      selects.push(literal);
    }
  }
  for (const embed of text.matchAll(/\bprofiles(?:![\w]+)?\(([^)]*)\)/g)) selects.push(embed[1]);
  return selects;
}

describe("profile reads", () => {
  it("never list the email column", () => {
    expect(columnList(PROFILE_COLUMNS)).not.toContain("email");
    expect(columnList(PROFILE_COLUMNS)).toContain("email_announcements");
  });

  it("select neither email nor every column anywhere in the app", () => {
    const found = sourceFiles(SRC).flatMap((path) =>
      profileSelects(readFileSync(path, "utf8")).map((select) => ({ path: path.slice(SRC.length + 1), select })),
    );
    expect(found.length).toBeGreaterThan(0);
    for (const { path, select } of found) {
      expect({ path, forbidden: columnList(select).filter((column) => FORBIDDEN.has(column)) }).toEqual({
        path,
        forbidden: [],
      });
    }
  });

  it("catches an email or star select", () => {
    expect(profileSelects('client.from("profiles").select("id, email")')).toEqual(["id, email"]);
    expect(profileSelects('client.from("profiles").select("*")')).toEqual(["*"]);
    expect(profileSelects('client.from("groups").select("id, profiles(first_name, email)")')).toEqual([
      "first_name, email",
    ]);
  });
});
