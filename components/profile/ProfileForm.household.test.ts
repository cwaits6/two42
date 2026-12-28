// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HouseholdListing } from "@/lib/households/samePerson";
import type { FamilyUnit, Profile } from "@/lib/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Every write in the order it was made. */
const writes = vi.fn();
const db = {
  listings: [] as HouseholdListing[],
  listingsError: null as { code: string } | null,
  profileError: null as { code: string } | null,
  placeError: null as { code: string } | null,
};
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    rpc: async (name: string, args: unknown) => {
      writes(name, args);
      return { data: null, error: db.placeError };
    },
    from: (table: string) => {
      if (table === "family_members") {
        const chain = {
          select: () => chain,
          eq: () => chain,
          order: () => chain,
          returns: async () => ({ data: db.listingsError ? null : db.listings, error: db.listingsError }),
        };
        return chain;
      }
      return {
        update: (values: unknown) => {
          writes("profiles", values);
          return {
            eq: () => ({
              select: async () => ({ data: db.profileError ? null : [{ id: "eli" }], error: db.profileError }),
            }),
          };
        },
      };
    },
  }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/storage/upload", () => ({ mintSignedUrl: vi.fn(), uploadImage: vi.fn(), deleteImage: vi.fn() }));
const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn() };
vi.mock("sonner", () => ({ toast }));

const { ProfileForm } = await import("./ProfileForm");

const FAMILIES = [
  { id: "okafor", family_name: "The Okafor Family" },
  { id: "nash", family_name: "Nash" },
] as FamilyUnit[];
const ELI = {
  id: "eli",
  first_name: "Elijah",
  last_name: "Okafor",
  preferred_name: "Eli",
  role: "member",
  email: null,
  birth_month: null,
  family_id: null,
  // What every new member is stored with.
  relationship: "primary",
} as Profile;
const listing = (over: Partial<HouseholdListing> = {}): HouseholdListing => ({
  id: "l1",
  first_name: "Eli",
  last_name: null,
  preferred_name: null,
  relationship: "child",
  birth_month: null,
  birth_day: null,
  claimed_profile_id: null,
  ...over,
});

let root: Root;

async function mount(over: Partial<Profile> = {}, withoutAccount = true, householdsWithPrimary: string[] | null = null) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      createElement(ProfileForm, {
        profile: { ...ELI, ...over },
        families: FAMILIES,
        isAdmin: true,
        withoutAccount,
        householdsWithPrimary,
      }),
    ),
  );
}
const field = (id: string) => document.getElementById(id);
const options = async (id: string) => {
  await act(async () => field(id)!.click());
  // An earlier list can still be in the document, closed.
  const list = document.getElementById(field(id)!.getAttribute("aria-controls") ?? "");
  return [...(list ?? document).querySelectorAll<HTMLElement>('[role="option"]')];
};
async function choose(id: string, label: string) {
  const option = (await options(id)).find((o) => o.textContent === label);
  if (!option) throw new Error(`No option ${label}`);
  await act(async () => option.click());
}
async function type(id: string, value: string) {
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    setValue.call(field(id), value);
    field(id)!.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const submit = () => act(async () => document.querySelector("form")!.requestSubmit());
const dialog = () => document.querySelector('[role="dialog"]');
const button = (name: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => b.textContent === name)!;
const press = (name: string) => act(async () => button(name).click());
async function placeAsChild() {
  await choose("family_id", "The Okafor Family");
  await choose("relationship", "Child");
}

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(db, { listings: [], listingsError: null, profileError: null, placeError: null });
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
});

describe("the household of a member without an account", () => {
  it("shows Relationship once a household is chosen, with nothing chosen and no Primary", async () => {
    await mount();
    expect(field("family_id")?.textContent).toContain("No household");
    expect(field("relationship")).toBeNull();
    await choose("family_id", "The Okafor Family");
    expect(field("relationship")?.textContent).toContain("Choose a relationship");
    expect((await options("relationship")).map((o) => o.textContent)).toEqual(["Child", "Spouse", "Parent", "Sibling", "Other"]);
  });

  it("doesn't save a household without a relationship, and says so at the field", async () => {
    await mount();
    await choose("family_id", "The Okafor Family");
    await submit();
    const trigger = field("relationship")!;
    expect(document.getElementById(trigger.getAttribute("aria-describedby")!)?.textContent).toBe("Choose their relationship.");
    expect(document.activeElement).toBe(trigger);
    expect(writes).not.toHaveBeenCalled();
  });

  it("saves the household and relationship in one write when nobody matches", async () => {
    db.listings = [listing({ first_name: "Ana" })];
    await mount();
    await placeAsChild();
    await submit();
    expect(writes).toHaveBeenCalledTimes(1);
    expect(writes.mock.calls[0][1]).toMatchObject({ family_id: "okafor", relationship: "child" });
    expect(toast.success).toHaveBeenCalledWith("Profile saved.");
  });

  it("shows the saved relationship, empties it for another household and brings it back", async () => {
    await mount({ family_id: "okafor", relationship: "sibling" });
    expect(field("relationship")?.textContent).toContain("Sibling");
    await choose("family_id", "Nash");
    expect(field("relationship")?.textContent).toContain("Choose a relationship");
    await choose("family_id", "The Okafor Family");
    expect(field("relationship")?.textContent).toContain("Sibling");
  });

  it("offers Primary only where it is already saved", async () => {
    await mount({ family_id: "okafor", relationship: "primary" });
    expect(field("relationship")?.textContent).toContain("Primary");
    await choose("family_id", "Nash");
    expect((await options("relationship")).map((o) => o.textContent)).not.toContain("Primary");
  });

  it("takes the member out with No household, and leaves the stored relationship", async () => {
    await mount({ family_id: "okafor", relationship: "child" });
    await choose("family_id", "No household");
    await submit();
    expect(writes.mock.calls[0][1]).toMatchObject({ family_id: null });
    expect(writes.mock.calls[0][1]).not.toHaveProperty("relationship");
  });

  it("sends neither the household nor the relationship when an edit touches neither", async () => {
    await mount({ family_id: "okafor", relationship: "child" });
    await submit();
    expect(writes).toHaveBeenCalledTimes(1);
    expect(writes.mock.calls[0][1]).not.toHaveProperty("family_id");
    expect(writes.mock.calls[0][1]).not.toHaveProperty("relationship");
  });

  it("sends only the relationship when only that changed", async () => {
    await mount({ family_id: "okafor", relationship: "child" });
    await choose("relationship", "Sibling");
    await submit();
    expect(writes.mock.calls[0][1]).toMatchObject({ relationship: "sibling" });
    expect(writes.mock.calls[0][1]).not.toHaveProperty("family_id");
  });
});

describe("the household of a person with an account", () => {
  const FIVE = ["Child", "Spouse", "Parent", "Sibling", "Other"];
  const WITH_ACCOUNT = { email: "eli@example.com" };
  const labels = async () => (await options("relationship")).map((o) => o.textContent);

  it("shows the stored relationship, and none outside a household", async () => {
    await mount({ ...WITH_ACCOUNT, family_id: "okafor", relationship: "sibling" }, false, ["okafor"]);
    expect(field("relationship")?.textContent).toContain("Sibling");
    await act(async () => root.unmount());
    await mount(WITH_ACCOUNT, false, []);
    expect(field("relationship")).toBeNull();
  });

  it("changes Primary to Child in one write, and still offers Primary back", async () => {
    await mount({ ...WITH_ACCOUNT, family_id: "okafor", relationship: "primary" }, false, []);
    await choose("relationship", "Child");
    await submit();
    expect(writes).toHaveBeenCalledTimes(1);
    expect(writes.mock.calls[0][1]).toMatchObject({ relationship: "child" });
    expect(writes.mock.calls[0][1]).not.toHaveProperty("family_id");
    expect(await labels()).toEqual(["Primary", ...FIVE]);
  });

  it("saves nothing for a move, or from no household, until a relationship is chosen", async () => {
    for (const family_id of ["okafor", null]) {
      await mount({ ...WITH_ACCOUNT, family_id, relationship: "child" }, false, ["okafor", "nash"]);
      await choose("family_id", "Nash");
      expect(field("relationship")?.textContent).toContain("Choose a relationship");
      await submit();
      expect(document.getElementById("relationship-error")?.textContent).toBe("Choose their relationship.");
      expect(writes).not.toHaveBeenCalled();
      await act(async () => root.unmount());
      document.body.innerHTML = "";
    }
    await mount({ ...WITH_ACCOUNT, family_id: "okafor", relationship: "child" }, false, ["okafor", "nash"]);
    await choose("family_id", "Nash");
    await choose("relationship", "Parent");
    await submit();
    expect(writes.mock.calls[0][1]).toMatchObject({ family_id: "nash", relationship: "parent" });
  });

  it("brings the stored relationship back with the saved household", async () => {
    await mount({ ...WITH_ACCOUNT, family_id: "okafor", relationship: "child" }, false, []);
    await choose("family_id", "Nash");
    await choose("family_id", "The Okafor Family");
    expect(field("relationship")?.textContent).toContain("Child");
  });

  it("offers Primary where nobody else with an account is, and only there", async () => {
    await mount({ ...WITH_ACCOUNT, family_id: "okafor", relationship: "child" }, false, ["okafor"]);
    expect(await labels()).toEqual(FIVE);
    await act(async () => root.unmount());
    await mount({ ...WITH_ACCOUNT, family_id: "okafor", relationship: "child" }, false, ["okafor"]);
    await choose("family_id", "Nash");
    expect(await labels()).toEqual(["Primary", ...FIVE]);
  });

  it("offers no Primary when the households with one weren't given", async () => {
    await mount({ ...WITH_ACCOUNT, family_id: "okafor", relationship: "child" }, false);
    expect(await labels()).toEqual(FIVE);
  });

  it("never asks whether they are someone the household lists", async () => {
    db.listings = [listing()];
    await mount(WITH_ACCOUNT, false, []);
    await placeAsChild();
    await submit();
    expect(dialog()).toBeNull();
    expect(writes.mock.calls.map(([name]) => name)).toEqual(["profiles"]);
    expect(writes.mock.calls[0][1]).toMatchObject({ family_id: "okafor", relationship: "child" });
  });
});

describe("the same-person question", () => {
  it("asks before anything saves, and Cancel saves nothing and keeps what was entered", async () => {
    db.listings = [listing()];
    await mount();
    await placeAsChild();
    await submit();
    expect(dialog()?.textContent).toContain("Is this the same Eli?");
    expect(dialog()?.textContent).toContain("Eli is already listed in the household named The Okafor Family without an account.");
    expect(document.querySelector('[role="dialog"] [type="radio"]')).toBeNull();
    await press("Cancel");
    expect(writes).not.toHaveBeenCalled();
    expect(field("family_id")?.textContent).toContain("The Okafor Family");
    expect(field("relationship")?.textContent).toContain("Child");
  });

  it("matches and names them by the name being saved, not the saved one", async () => {
    db.listings = [listing({ first_name: "Theo", last_name: "Marsh" }), listing({ id: "old", last_name: "Okafor" })];
    await mount();
    await type("first_name", "Theodore");
    await type("last_name", "Marsh");
    await type("preferred_name", "Theo");
    await placeAsChild();
    await submit();
    expect(dialog()?.textContent).toContain("Is this the same Theo?");
    expect(dialog()?.textContent).toContain("Theo Marsh is already listed in the household named The Okafor Family");
    await press("Same person");
    expect(writes.mock.calls[1][1]).toMatchObject({ _listing_id: "l1" });
    expect(toast.success).toHaveBeenCalledWith("Profile saved. Theodore is listed once in the household.");
  });

  it("saves the details, then the household and the tie together, for Same person", async () => {
    db.listings = [listing()];
    await mount();
    await placeAsChild();
    await submit();
    await press("Same person");
    expect(writes.mock.calls.map(([name]) => name)).toEqual(["profiles", "place_member_as_listing"]);
    expect(writes.mock.calls[0][1]).not.toHaveProperty("family_id");
    expect(writes.mock.calls[0][1]).not.toHaveProperty("relationship");
    expect(writes.mock.calls[1][1]).toEqual({ _member_id: "eli", _listing_id: "l1", _household_id: "okafor", _relationship: "child" });
    expect(toast.success).toHaveBeenCalledWith("Profile saved. Elijah is listed once in the household.");
  });

  it("saves without a tie for Different person, and doesn't ask again on a later save", async () => {
    db.listings = [listing()];
    await mount();
    await placeAsChild();
    await submit();
    await press("Different person");
    expect(writes.mock.calls).toHaveLength(1);
    expect(writes.mock.calls[0][1]).toMatchObject({ family_id: "okafor", relationship: "child" });
    await submit();
    expect(writes.mock.calls.map(([name]) => name)).toEqual(["profiles", "profiles"]);
  });

  it("asks to pick when two match, and Different person needs no pick", async () => {
    db.listings = [listing(), listing({ id: "l2", first_name: "Elijah", last_name: "Okafor", relationship: "other", birth_month: 3, birth_day: 14 })];
    await mount();
    await placeAsChild();
    await submit();
    expect(dialog()?.textContent).toContain("More than one person in the household named The Okafor Family");
    const choices = [...document.querySelectorAll<HTMLLabelElement>('[role="dialog"] label')];
    expect(choices.map((c) => c.textContent)).toEqual(["Eli, Child", "Elijah Okafor, Other, March 14"]);
    expect(button("Same person").disabled).toBe(true);
    expect(button("Different person").disabled).toBe(false);
    await act(async () => choices[1].querySelector("input")!.click());
    await press("Same person");
    expect(writes.mock.calls[1][1]).toMatchObject({ _listing_id: "l2" });
  });

  it("saves nothing when the household's list can't be read", async () => {
    db.listingsError = { code: "08006" };
    await mount();
    await placeAsChild();
    await submit();
    expect(writes).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith("Couldn't save the profile. Try again.");
  });

  it("never reaches the household when the details are refused, and closes over the field", async () => {
    db.listings = [listing()];
    db.profileError = { code: "NA003" };
    await mount();
    await placeAsChild();
    await submit();
    await press("Same person");
    expect(writes.mock.calls.map(([name]) => name)).toEqual(["profiles"]);
    expect(document.getElementById("email-error")?.textContent).toBe("Someone in this church already uses that email.");
  });

  it("says the save failed when the tie is refused, and asks again on a retry", async () => {
    db.listings = [listing()];
    db.placeError = { code: "HP004" };
    await mount();
    await placeAsChild();
    await submit();
    await press("Same person");
    expect(toast.error).toHaveBeenCalledWith("Couldn't save the profile. Try again.");
    expect(toast.success).not.toHaveBeenCalled();
    await submit();
    expect(dialog()?.textContent).toContain("Is this the same Eli?");
  });
});
