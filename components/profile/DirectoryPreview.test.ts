// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const names = (first: string) => ({ first_name: first, last_name: "Sample", preferred_name: null, suffix: null });
const link = (id: string, first: string) => ({
  kind: "link",
  id: `l-${id}`,
  person_id: id,
  person_is: "parent",
  ...names(first),
  avatar_url: null,
  gender: null,
  has_login: true,
  person_hidden: false,
  viewer_hidden: false,
});
const tables: Record<string, unknown> = {
  profiles: {
    id: "me",
    ...names("Sam"),
    avatar_url: null,
    role: "member",
    relationship: "primary",
    family_id: "home",
    is_unlisted: false,
    hide_email: false,
    social_profiles: null,
  },
  team_members: [],
  families_directory_full: {
    id: "home",
    family_name: "Sample",
    photo_url: null,
    members: [{ id: "nan", ...names("Nan"), relationship: "parent", avatar_url: null, phone_mobile: null }],
    family_members_list: [],
  },
};
const answers: Record<string, unknown> = {
  get_own_email: "sam@example.test",
  my_family: [link("nan", "Nan"), link("pat", "Pat")],
};

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/components/layout/SidebarContext", () => ({ useMessagesOn: () => false }));
vi.mock("@/lib/storage/upload", () => ({
  mintSignedUrl: async (url: string | null) => url,
  mintSignedUrls: async (urls: (string | null)[]) => urls,
}));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    auth: { getUser: async () => ({ data: { user: { id: "me" } } }) },
    rpc: async (name: string) => ({ data: answers[name], error: null }),
    from: (table: string) => {
      const read = Promise.resolve({ data: tables[table], error: null });
      const chain = { select: () => chain, eq: () => chain, single: () => read, maybeSingle: () => read, then: read.then.bind(read) };
      return chain;
    },
  }),
}));

const { DirectoryPreview } = await import("./DirectoryPreview");

let root: Root;
beforeEach(() => {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
});

it("shows a parent in another household under Family, and leaves out one the person lives with", async () => {
  await act(async () => root.render(createElement(DirectoryPreview)));
  await act(async () => document.querySelector("button")!.click());
  const family = document.querySelector('section[aria-label="Family"]');
  expect(family?.textContent).toContain("Pat Sample");
  expect(family?.textContent).not.toContain("Nan Sample");
});
