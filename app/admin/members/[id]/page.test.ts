import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement, ReactNode } from "react";
import { loggedLines } from "@/lib/log/testing";

vi.mock("next/navigation", () => ({
  redirect: (target: string) => {
    throw new Error(`redirect:${target}`);
  },
  notFound: () => {
    throw new Error("notFound");
  },
}));

const VIEWER = "11111111-1111-4111-8111-111111111111";
const SOMEONE_ELSE = "22222222-2222-4222-8222-222222222222";
vi.mock("@/lib/supabase/current-user", () => ({
  getOptionalUser: async () => ({ id: VIEWER, email: undefined }),
}));

const { MemberRole } = vi.hoisted(() => ({ MemberRole: () => null }));
vi.mock("./MemberRole", () => ({ MemberRole }));
const { ErrorState } = vi.hoisted(() => ({ ErrorState: () => null }));
vi.mock("@/components/states/ErrorState", () => ({ ErrorState }));
const { ProfileForm } = vi.hoisted(() => ({ ProfileForm: () => null }));
vi.mock("@/components/profile/ProfileForm", () => ({ ProfileForm }));
const { MemberAccountActions } = vi.hoisted(() => ({ MemberAccountActions: () => null }));
vi.mock("./MemberAccountActions", () => ({ MemberAccountActions }));
const { MemberFamilyCard } = vi.hoisted(() => ({ MemberFamilyCard: () => null }));
vi.mock("@/components/admin/MemberFamilyCard", () => ({ MemberFamilyCard }));

type CountRead = { count: number | null; error: { message: string } | null; status: number };
const db = vi.hoisted(() => ({
  admins: 1,
  everyone: 5,
  failedCount: null as CountRead | null,
  failed: null as "person" | "email" | "households" | null,
  /** A member RLS hides, such as one in another church. */
  hidden: false,
  /** A member a leader added who cannot sign in. */
  hasLogin: true,
  role: "member",
  /** The read of the church's accounts for Link to account fails. */
  accountsFail: false,
  /** Households another person with an account is Primary of. */
  primaries: [] as string[],
  primariesFail: false,
  primariesExcept: null as unknown,
  /** The roles the accounts read was filtered to. */
  accountRoles: null as unknown,
}));

const READ_FAILED = { data: null, error: { message: "boom", code: "08006" } };

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => {
      const filters: Record<string, unknown> = {};
      let counting = false;
      const chain = {
        select: (_columns: string, options?: { count?: string; head?: boolean }) => {
          counting = options?.count === "exact";
          return chain;
        },
        eq: (column: string, value: unknown) => {
          filters[column] = value;
          return chain;
        },
        in: (column: string, values: unknown) => {
          if (table === "profiles" && column === "role") db.accountRoles = values;
          return chain;
        },
        neq: (column: string, value: unknown) => {
          if (column === "id") db.primariesExcept = value;
          return chain;
        },
        not: () => chain,
        order: () => chain,
        range: (from: number) => {
          filters.from = from;
          return chain;
        },
        returns: () => chain,
        single: async () => ({
          data: { id: filters.id, role: "admin", family_id: null, relationship: null, first_name: "Ada", last_name: "Test" },
        }),
        maybeSingle: async () => {
          if (db.failed === "person") return READ_FAILED;
          if (db.hidden) return { data: null, error: null };
          return {
            data: { id: filters.id, role: db.role, first_name: "Ada", last_name: "Test", has_login: db.hasLogin },
            error: null,
          };
        },
        then: (resolve: (value: unknown) => void) => {
          if (table.startsWith("records_")) return resolve({ data: [], error: null });
          if (table !== "profiles") return resolve(db.failed === "households" ? READ_FAILED : { data: [], error: null });
          if (filters.relationship === "primary") {
            if (db.primariesFail) return resolve(READ_FAILED);
            const rows = filters.has_login === true ? db.primaries.map((family_id) => ({ family_id })) : [];
            return resolve({ data: filters.from === 0 ? rows : [], error: null });
          }
          if (filters.has_login === true) {
            return resolve(db.accountsFail ? READ_FAILED : { data: [], error: null });
          }
          if (db.failedCount) return resolve(db.failedCount);
          // A count that loses its role filter counts everyone in the church.
          const count = filters.role === "admin" ? db.admins : db.everyone;
          return resolve({ count: counting ? count : null, error: null, status: 200 });
        },
      };
      return chain;
    },
    rpc: () => ({
      eq: () => ({
        maybeSingle: async () =>
          db.failed === "email" ? READ_FAILED : { data: db.hidden ? null : { email: "ada@example.test" }, error: null },
      }),
    }),
  }),
}));

const { default: EditMemberPage } = await import("./page");

function find(node: ReactNode, type: unknown): ReactElement<Record<string, unknown>> | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = find(child, type);
      if (found) return found;
    }
    return null;
  }
  if (!node || typeof node !== "object" || !("props" in node)) return null;
  const element = node as ReactElement<{ children?: ReactNode }>;
  if (element.type === type) return element as ReactElement<Record<string, unknown>>;
  return find(element.props.children, type);
}

async function lockReasonFor(memberId: string) {
  const page = await EditMemberPage({ params: Promise.resolve({ id: memberId }) });
  const control = find(page, MemberRole);
  if (!control) throw new Error("The page rendered no role control");
  return control.props.lockReason;
}

const ADD_ANOTHER = "A church needs at least one church admin, so add another before changing your role.";
const ASK_ANOTHER = "Another church admin can change your role.";

beforeEach(() => {
  db.admins = 1;
  db.accountsFail = false;
  db.accountRoles = null;
  db.primaries = [];
  db.primariesFail = false;
  db.primariesExcept = null;
  db.failedCount = null;
  db.failed = null;
  db.hidden = false;
  db.hasLogin = true;
  db.role = "member";
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Edit member's role lock", () => {
  it("locks the only church admin's own role and says to add another", async () => {
    expect(await lockReasonFor(VIEWER)).toBe(ADD_ANOTHER);
  });

  it("locks the viewer's own role when other church admins exist, and points to them", async () => {
    db.admins = 2;
    expect(await lockReasonFor(VIEWER)).toBe(ASK_ANOTHER);
  });

  it("leaves someone else's role open", async () => {
    expect(await lockReasonFor(SOMEONE_ELSE)).toBeNull();
  });

  it.each([
    ["the API is down", { count: null, error: { message: "" }, status: 503 }],
    ["the response carries no error and no count", { count: null, error: null, status: 404 }],
  ])("reads an uncounted church as having one church admin when %s", async (_case, read) => {
    const logged = vi.spyOn(console, "log").mockImplementation(() => {});
    db.admins = 2;
    db.failedCount = read;

    expect(await lockReasonFor(VIEWER)).toBe(ADD_ANOTHER);
    expect(loggedLines(logged)).toEqual([
      expect.objectContaining({
        what: "Failed to count church admins",
        route: "/admin/members/[id]",
        ids: { status: read.status },
      }),
    ]);
  });
});

const renderFor = (memberId: string) => EditMemberPage({ params: Promise.resolve({ id: memberId }) });

describe("Edit member's reads", () => {
  it.each([
    ["person", "Failed to load the member"],
    ["email", "Failed to load the member's email"],
    ["households", "Failed to load households"],
  ] as const)("shows the failed state, not the form, when the %s read fails", async (read, what) => {
    const logged = vi.spyOn(console, "log").mockImplementation(() => {});
    db.failed = read;

    const page = await renderFor(SOMEONE_ELSE);
    expect(find(page, ErrorState)?.props.thing).toBe("this member");
    expect(find(page, MemberRole)).toBeNull();
    expect(loggedLines(logged)).toEqual([expect.objectContaining({ what, route: "/admin/members/[id]" })]);
  });

  it("says Page not found for a member the viewer's church does not have", async () => {
    db.hidden = true;
    await expect(renderFor(SOMEONE_ELSE)).rejects.toThrow("notFound");
  });

  it("says Page not found for an id that is not a member id", async () => {
    await expect(renderFor("not-an-id")).rejects.toThrow("notFound");
  });
});

describe("who is Primary of each household", () => {
  it("names the households where someone else with an account is, for a person with one", async () => {
    db.primaries = ["f1", "f2"];
    const page = await renderFor(SOMEONE_ELSE);
    expect(find(page, ProfileForm)?.props.householdsWithPrimary).toEqual(["f1", "f2"]);
    expect(db.primariesExcept).toBe(SOMEONE_ELSE);
  });

  it("isn't read for a member without an account", async () => {
    db.hasLogin = false;
    db.primariesFail = true;
    const page = await renderFor(SOMEONE_ELSE);
    expect(find(page, ProfileForm)?.props.householdsWithPrimary).toBeNull();
  });

  it("shows the failed state, not a form that could offer a second Primary, when the read fails", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    db.primariesFail = true;
    const page = await renderFor(SOMEONE_ELSE);
    expect(find(page, ErrorState)?.props.thing).toBe("this member");
    expect(find(page, ProfileForm)).toBeNull();
  });
});

describe("Edit member without an account", () => {
  it("offers no church role, and tells the form to leave out what needs a sign-in", async () => {
    db.hasLogin = false;
    const page = await renderFor(SOMEONE_ELSE);
    expect(find(page, MemberRole)).toBeNull();
    expect(find(page, ProfileForm)?.props.withoutAccount).toBe(true);
    expect(JSON.stringify(page)).toContain("They cannot sign in, so they have no church role here.");
  });

  it("offers every account that can sign in, whatever its stored role", async () => {
    db.hasLogin = false;
    await renderFor(SOMEONE_ELSE);
    expect([...(db.accountRoles as string[])].sort()).toEqual(["admin", "content_editor", "member"]);
  });

  it("keeps the form when the church's accounts cannot be read, and tells only the account actions", async () => {
    db.hasLogin = false;
    db.accountsFail = true;
    const page = await renderFor(SOMEONE_ELSE);
    expect(find(page, ProfileForm)).not.toBeNull();
    expect(find(page, ErrorState)).toBeNull();
    expect(find(page, MemberAccountActions)?.props.accounts).toBeNull();
  });

  it("keeps the role and the whole form for a member with an account", async () => {
    const page = await renderFor(SOMEONE_ELSE);
    expect(find(page, MemberRole)).not.toBeNull();
    const form = find(page, ProfileForm)?.props;
    expect(form?.withoutAccount).toBe(false);
    expect(form?.profile).not.toHaveProperty("has_login");
  });
});

describe("the Family card", () => {
  it.each([
    { hasLogin: true, role: "member", canAct: false },
    { hasLogin: false, role: "member", canAct: true },
    { hasLogin: true, role: "pending", canAct: false },
    { hasLogin: false, role: "pending", canAct: false },
  ])("lists links for everyone, and acts only for an approved member without an account: %o", async ({ hasLogin, role, canAct }) => {
    Object.assign(db, { hasLogin, role });
    const card = find(await renderFor(SOMEONE_ELSE), MemberFamilyCard);
    expect(card?.props.member).toMatchObject({ id: SOMEONE_ELSE, first_name: "Ada", last_name: "Test" });
    expect(card?.props.canAct).toBe(canAct);
  });
});
