import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));
vi.mock("@/lib/supabase/current-user", () => ({ getOptionalUser: async () => ({ id: "pat" }) }));
const preview = {
  member_name: "Eli Okafor",
  group_name: "Young Families",
  requester_name: "Lena Lead",
  household_id: null as string | null,
  household_name: null as string | null,
};
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ rpc: async () => ({ data: [preview], error: null }) }),
}));

const { default: LinkAccountPage } = await import("./page");
const { mintToken } = await import("@/lib/members/accountRequests");

const text = async () =>
  renderToStaticMarkup(await LinkAccountPage({ params: Promise.resolve({ token: mintToken() }) }))
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ");

beforeEach(() => Object.assign(preview, { household_id: null, household_name: null }));

describe("the page where an account holder confirms a link", () => {
  it("names the household when they will join it", async () => {
    Object.assign(preview, { household_id: "h1", household_name: "The Okafor Family" });
    const shown = await text();
    expect(shown).toContain("The Okafor Family household");
    expect(shown).toContain(
      "If you link, that member's groups, teams, serving dates and family links move to your account, and you're added to the household named The Okafor Family. The member without an account is deleted. This can't be undone.",
    );
  });

  it("names no household when they won't", async () => {
    const shown = await text();
    expect(shown).not.toContain("household");
    expect(shown).toContain(
      "If you link, that member's groups, teams, serving dates and family links move to your account and the member without an account is deleted. This can't be undone.",
    );
  });
});
