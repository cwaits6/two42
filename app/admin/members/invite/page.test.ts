import { describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { orderOf, pagedTestClient, rowsOf, type PagedTable } from "@/lib/supabase/pagedTestClient";

const supabase = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => supabase.current }));
vi.mock("./InvitePersonForm", () => ({ InvitePersonForm: () => null }));
vi.mock("@/lib/log", () => ({ logError: vi.fn() }));

const { default: InvitePersonPage } = await import("./page");
const { InvitePersonForm } = await import("./InvitePersonForm");

type Option = { value: string; label: string };

async function households(family_units: PagedTable) {
  const fake = pagedTestClient({ tables: { family_units } });
  supabase.current = fake.client;
  const page = (await InvitePersonPage()) as ReactElement<{ children: ReactElement<{ households: Option[] | null }>[] }>;
  const form = page.props.children.find((child) => child.type === InvitePersonForm)!;
  return { offered: form.props.households, reads: fake.readsOf("family_units") };
}

describe("InvitePersonPage", () => {
  it("offers every household past one page, read in a unique order", async () => {
    const { offered, reads } = await households(rowsOf(1001, (i) => ({ id: `h${i}`, family_name: `Family ${i}` })));

    expect(offered).toHaveLength(1001);
    expect(offered?.at(-1)).toEqual({ value: "h1000", label: "Family 1000" });
    expect(orderOf(reads[0])).toEqual(["family_name", "id"]);
  });

  it("offers no list, rather than a short one, when the read fails", async () => {
    const { offered } = await households({ error: { code: "57014", message: "timeout" } });

    expect(offered).toBeNull();
  });
});
