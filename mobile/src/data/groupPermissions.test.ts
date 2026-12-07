import { readFileSync } from "fs";
import { join } from "path";

import { GROUP_PERMISSIONS, isGroupPermission } from "./groupPermissions";

describe("group permissions", () => {
  it("lists the database's group_permission enum in its order", () => {
    const types = readFileSync(join(__dirname, "../../../lib/supabase/database.types.ts"), "utf8");
    const listed = /"group_permission": \[([^\]]+)\]/.exec(types)?.[1];
    expect(listed).toBeDefined();
    expect(JSON.parse(`[${listed}]`)).toEqual([...GROUP_PERMISSIONS]);
  });

  it("knows a permission from anything else", () => {
    expect(isGroupPermission("teams")).toBe(true);
    expect(isGroupPermission("owner")).toBe(false);
  });
});
