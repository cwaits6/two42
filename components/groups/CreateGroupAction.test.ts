// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GroupCreationPolicy } from "@/lib/groups/creation";
import { CreateGroupAction } from "./CreateGroupAction";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  creation: { policy: "approval", isOrgAdmin: false } as { policy: string; isOrgAdmin: boolean },
  rows: [] as { id: string; name: string }[],
  from: vi.fn(),
  eq: vi.fn(),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/components/groups/GroupProvider", () => ({ useGroupCreation: () => mocks.creation }));
vi.mock("@/components/groups/CreateGroupDialog", () => ({ CreateGroupDialog: () => null }));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    from: (table: string) => {
      mocks.from(table);
      const chain = {
        select: () => chain,
        eq: (column: string, value: string) => {
          mocks.eq(column, value);
          return chain;
        },
        order: () => Promise.resolve({ data: mocks.rows, error: null }),
      };
      return chain;
    },
  }),
}));

let root: Root;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.rows = [];
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
});

async function render(policy: GroupCreationPolicy, isOrgAdmin = false) {
  mocks.creation = { policy, isOrgAdmin };
  await act(async () => root.render(createElement(CreateGroupAction)));
}

const buttons = () => [...document.querySelectorAll("button")].map((b) => b.textContent?.trim());
const BREAKFAST = { id: "r1", name: "Men's Breakfast" };
const WAITING = `Waiting for approval: ${BREAKFAST.name}`;

describe("CreateGroupAction", () => {
  it("lists the member's pending requests under Request a group", async () => {
    mocks.rows = [BREAKFAST];
    await render("approval");
    expect(buttons()).toEqual(["Request a group"]);
    expect(document.body.textContent).toContain(WAITING);
    expect(mocks.from).toHaveBeenCalledWith("group_requests");
    expect(mocks.eq).toHaveBeenCalledWith("status", "pending");
  });

  it("stops listing pending requests once the viewer is a church admin", async () => {
    mocks.rows = [BREAKFAST];
    await render("approval");
    expect(document.body.textContent).toContain(WAITING);
    await render("approval", true);
    expect(document.body.textContent).not.toContain(WAITING);
  });

  it("keeps a pending request listed, with no button, once only church admins add groups", async () => {
    mocks.rows = [BREAKFAST];
    await render("admins");
    expect(buttons()).toEqual([]);
    expect(document.body.textContent).toContain(WAITING);
  });

  it("keeps a pending request listed under Add a group once members add groups themselves", async () => {
    mocks.rows = [BREAKFAST];
    await render("open");
    expect(buttons()).toEqual(["Add a group"]);
    expect(document.body.textContent).toContain(WAITING);
  });

  it("renders nothing when only church admins add groups and nothing is waiting", async () => {
    await render("admins");
    expect(document.body.textContent).toBe("");
    expect(document.querySelector("ul, button")).toBeNull();
  });

  it("never reads requests for a church admin, whose read would return the whole church's", async () => {
    mocks.rows = [BREAKFAST];
    await render("admins", true);
    expect(buttons()).toEqual(["Add a group"]);
    expect(mocks.from).not.toHaveBeenCalled();
    expect(document.body.textContent).not.toContain("Waiting for approval");
  });
});
