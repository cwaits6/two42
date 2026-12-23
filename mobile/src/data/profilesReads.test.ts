import { readdirSync, readFileSync } from "fs";
import { pathToFileURL } from "url";

import { PROFILE_NOTICE_COLUMNS } from "@/shared/notificationChoices";

import { PROFILE_COLUMNS } from "./profileColumns";

const SRC = new URL("../", pathToFileURL(`${__dirname}/`));

// A member's address is read only through get_own_email() or the directory,
// which honour hide_email; the profiles column grant leaves email out.
const FORBIDDEN = new Set(["email", "*"]);

/** Every app source file under src/, relative to it. */
const sourceFiles = () =>
  readdirSync(SRC, { recursive: true, encoding: "utf8" }).filter(
    (path) => /\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path),
  );

const columnList = (select: string) => select.split(",").map((column) => column.trim());

/** The column list of every select on a profiles query, or of an embedded profiles read. */
function profileSelects(text: string): string[] {
  const selects: string[] = [];
  for (const chain of text.split('.from("profiles")').slice(1)) {
    const next = chain.split(".from(")[0];
    // A count's options, such as { count: "exact", head: true }, follow the column list.
    const argument = /\.select\(\s*([^)]*?)\s*\)/.exec(next)?.[1]?.replace(/,\s*\{[^}]*\}$/, "");
    if (argument === undefined) continue;
    if (argument === "PROFILE_COLUMNS") selects.push(PROFILE_COLUMNS);
    else if (argument === "PROFILE_NOTICE_COLUMNS") selects.push(PROFILE_NOTICE_COLUMNS);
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
    const found = sourceFiles().flatMap((path) =>
      profileSelects(readFileSync(new URL(path, SRC), "utf8")).map((select) => ({ path, select })),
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
    expect(profileSelects('client.from("profiles").select("email", { count: "exact", head: true })')).toEqual(["email"]);
    expect(profileSelects('client.from("groups").select("id, profiles(first_name, email)")')).toEqual([
      "first_name, email",
    ]);
  });
});
