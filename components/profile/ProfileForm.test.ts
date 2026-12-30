// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AvatarCropStepProps } from "@/components/profile/AvatarCropStep";
import { expectRequiredConvention } from "@/components/ui/requiredFields.testing";
import type { FamilyUnit, Profile } from "@/lib/types";
import type { ProfileRecords } from "@/lib/integrations/records/labels";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const update = vi.fn();
const claimedUpdate = vi.fn();
const written = {
  rows: [{ id: "p1" }] as { id: string }[] | null,
  error: null as { code: string } | null,
  claimedError: null as { code: string } | null,
  // What the household record still holds after the clear: a policy can filter the write out.
  claimedKept: [] as { id: string }[],
  claimedReadError: null as { code: string } | null,
  sinceError: null as { code: string } | null,
};
const rpc = vi.fn();
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    rpc: async (name: string, args: unknown) => {
      rpc(name, args);
      return { error: written.sinceError };
    },
    from: (table: string) =>
      table === "family_members"
        ? {
            update: (values: unknown) => ({
              eq: async (column: string, id: string) => {
                claimedUpdate(values, column, id);
                return { error: written.claimedError };
              },
            }),
            select: () => ({
              eq: (column: string, id: string) => ({
                not: () => ({
                  limit: async () =>
                    column !== "claimed_profile_id" || id !== "p1"
                      ? { data: [], error: null }
                      : written.claimedReadError
                        ? { data: null, error: written.claimedReadError }
                        : { data: written.claimedKept, error: null },
                }),
              }),
            }),
          }
        : {
            update: (values: unknown) => {
              update(values);
              return { eq: () => ({ select: async () => ({ data: written.rows, error: written.error }) }) };
            },
          },
  }),
}));
const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("@/lib/storage/upload", () => ({ mintSignedUrl: vi.fn(), uploadImage: vi.fn(), deleteImage: vi.fn() }));
const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn() };
vi.mock("sonner", () => ({ toast }));
// Canvas and image decoding do not run in jsdom; the stand-in hands back a
// different file so a test can tell the cropped square from the picked one.
const cropped = new File(["square"], "avatar.jpg", { type: "image/jpeg" });
vi.mock("@/components/profile/AvatarCropStep", async () => {
  const { createElement: h } = await import("react");
  return {
    AvatarCropStep: ({ onSave, onClosed }: Pick<AvatarCropStepProps, "onSave" | "onClosed">) =>
      h(
        "div",
        { role: "dialog" },
        h("button", { type: "button", onClick: () => onClosed() }, "Cancel"),
        h("button", { type: "button", onClick: () => void onSave(cropped).then(onClosed) }, "Save photo"),
      ),
  };
});

const { ProfileForm } = await import("./ProfileForm");
type OwnMemberSince = import("./ProfileForm").OwnMemberSince;
const { deleteImage, uploadImage } = await import("@/lib/storage/upload");

const profile: Profile = {
  id: "p1",
  first_name: "Ada",
  last_name: "Lovelace",
  preferred_name: null,
  title: null,
  suffix: null,
  gender: null,
  role: "member",
  avatar_url: null,
  email: "ada@example.com",
  phone: null,
  phone_mobile: null,
  phone_home: null,
  phone_work: null,
  bio: null,
  address_line1: null,
  address_line2: null,
  city: null,
  state: null,
  postal_code: null,
  birth_month: 12,
  birth_day: 10,
  birth_year: null,
  occupation: null,
  employer: null,
  phonetic_first_name: null,
  phonetic_last_name: null,
  work_email: null,
  website_url: null,
  website_kind: null,
  social_profiles: null,
  family_id: null,
  is_unlisted: false,
  hide_email: false,
  relationship: "primary",
  email_announcements: true,
  setup_completed: true,
  approved_at: null,
  approved_by: null,
  updated_at: "2026-01-01T00:00:00Z",
};

let root: Root;

beforeEach(() => {
  vi.clearAllMocks();
  written.rows = [{ id: "p1" }];
  written.error = null;
  written.claimedError = null;
  written.claimedKept = [];
  written.claimedReadError = null;
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
});

async function mount(
  overrides: Partial<Profile> = {},
  props: {
    isAdmin?: boolean;
    editingOther?: boolean;
    family?: FamilyUnit;
    onSaved?: () => void;
    records?: ProfileRecords | null;
    memberSince?: OwnMemberSince;
  } = {},
) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () =>
    root.render(createElement(ProfileForm, { profile: { ...profile, ...overrides }, families: [], ...props })),
  );
  const field = (id: string) => {
    const el = document.getElementById(id);
    if (!el) throw new Error(`No field #${id}`);
    return el;
  };
  return {
    field,
    message: (id: string) => {
      const describedBy = field(id).getAttribute("aria-describedby");
      return describedBy ? document.getElementById(describedBy)?.textContent : undefined;
    },
    async submit() {
      await act(async () => container.querySelector("form")!.requestSubmit());
    },
    async choose(id: string, option: string) {
      await act(async () => field(id).click());
      const found = [...document.querySelectorAll('[role="option"]')].find((o) => o.textContent === option);
      if (!found) throw new Error(`No option ${option}`);
      await act(async () => (found as HTMLElement).click());
    },
    async type(id: string, value: string) {
      const input = field(id) as HTMLInputElement;
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      await act(async () => {
        setValue.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    },
  };
}

describe("ProfileForm inline errors", () => {
  it("marks every invalid field beside itself and focuses the first one", async () => {
    const form = await mount({ first_name: "", postal_code: "12" });
    await form.submit();

    expect(form.field("first_name").getAttribute("aria-invalid")).toBe("true");
    expect(form.message("first_name")).toBe("Enter a first name.");
    expect(form.field("postal_code").getAttribute("aria-invalid")).toBe("true");
    expect(form.message("postal_code")).toBe("Enter a 5-digit ZIP code, or ZIP+4.");
    expect(document.activeElement).toBe(form.field("first_name"));
    expect(update).not.toHaveBeenCalled();
  });

  it("refuses a name over 100 characters on its field, without saving", async () => {
    const form = await mount({ last_name: "a".repeat(101), preferred_name: "b".repeat(101) });
    await form.submit();

    expect(form.message("last_name")).toBe("Use 100 characters or fewer.");
    expect(form.message("preferred_name")).toBe("Use 100 characters or fewer.");
    expect(document.activeElement).toBe(form.field("last_name"));
    expect(update).not.toHaveBeenCalled();
  });

  it("marks the household surname checkbox when the surname it would save is over 100 characters", async () => {
    const family = { id: "f1", family_name: `${"a".repeat(101)} Family` } as FamilyUnit;
    const form = await mount({ last_name: "a".repeat(101), family_id: "f1" }, { family });
    await form.submit();

    expect(form.message("different_last_name")).toBe("Use 100 characters or fewer.");
    expect(document.activeElement).toBe(form.field("different_last_name"));
    expect(update).not.toHaveBeenCalled();
  });

  it("saves without a birthday", async () => {
    const form = await mount({ birth_month: null, birth_day: null });
    await form.submit();

    expect(document.querySelector('[aria-invalid="true"]')).toBeNull();
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ birth_month: null, birth_day: null, birth_year: null }),
    );
  });

  it("marks the day when a birthday has only its month", async () => {
    const form = await mount({ birth_month: 5, birth_day: null });
    await form.submit();

    expect(form.field("birth_day").getAttribute("aria-invalid")).toBe("true");
    expect(form.message("birth_day")).toBe("Enter the day of the birthday.");
    expect(document.activeElement).toBe(form.field("birth_day"));
    expect(update).not.toHaveBeenCalled();
  });

  it("takes the day's message away with the month for No date", async () => {
    const form = await mount({ birth_month: 5, birth_day: null });
    await form.submit();
    await form.choose("birth_month", "No date");

    expect(form.field("birth_day").getAttribute("aria-invalid")).toBeNull();
    expect(form.message("birth_day")).toBeUndefined();
  });

  it("marks a malformed email and an out-of-range birth year", async () => {
    const form = await mount({ email: "jane@", birth_year: 1850 }, { isAdmin: true });
    await form.submit();

    expect(form.field("email").getAttribute("aria-invalid")).toBe("true");
    expect(form.message("email")).toBe("Enter an email address like name@example.com.");
    expect(form.field("birth_year").getAttribute("aria-invalid")).toBe("true");
    expect(form.message("birth_year")).toBe(
      `Enter a year from 1900 to ${new Date().getFullYear()}, or leave it blank.`,
    );
    expect(document.activeElement).toBe(form.field("email"));
    expect(update).not.toHaveBeenCalled();
  });

  it("marks an email with an empty domain segment", async () => {
    const form = await mount({ email: "name@example..com" }, { isAdmin: true });
    await form.submit();

    expect(form.field("email").getAttribute("aria-invalid")).toBe("true");
    expect(update).not.toHaveBeenCalled();
  });

  it("keeps a field's message when it is left without a change", async () => {
    const form = await mount({ first_name: "" });
    await form.submit();
    await act(async () => {
      form.field("first_name").focus();
      form.field("first_name").blur();
    });

    expect(form.field("first_name").getAttribute("aria-invalid")).toBe("true");
    expect(form.message("first_name")).toBe("Enter a first name.");
  });

  it("clears a field's message once it is edited", async () => {
    const form = await mount({ first_name: "", postal_code: "12" });
    await form.submit();
    await form.type("first_name", "Ada");

    expect(form.field("first_name").hasAttribute("aria-invalid")).toBe(false);
    expect(form.message("first_name")).toBeUndefined();
    expect(form.field("postal_code").getAttribute("aria-invalid")).toBe("true");
  });

  it("saves with only a name and email, showing neither a phone nor the email", async () => {
    const form = await mount({ birth_month: null, birth_day: null, hide_email: true });
    await form.submit();

    expect(document.querySelector('[aria-invalid="true"]')).toBeNull();
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ phone_mobile: null, hide_email: true }));
  });

  it("writes hide_email and no retired hide setting or anniversary", async () => {
    const form = await mount();
    await form.submit();

    const payload = update.mock.calls[0][0] as Record<string, unknown>;
    expect(Object.keys(payload).filter((key) => key.startsWith("hide_"))).toEqual(["hide_email"]);
    expect(payload).not.toHaveProperty("anniversary");
  });

  it("offers no hide setting but the email one, with the notice above the fields", async () => {
    await mount({ phone_home: "+15125550134", occupation: "Teacher", city: "Austin" });

    const hideBoxes = [...document.querySelectorAll('input[type="checkbox"], button[role="checkbox"]')]
      .map((box) => box.id)
      .filter((id) => id.startsWith("hide_"));
    expect(hideBoxes).toEqual(["hide_email"]);
    expect(document.body.textContent).toContain(
      "Everything you add here shows in the directory, except a birth year, which can only go into a phone contact someone saves. Title isn't shown there. Gender shows only as Son or Daughter, for someone listed as a child in a household or under Family. Leave out anything you don't want shown.",
    );
    expect(document.body.textContent).toContain(
      "Lets people filter the directory by Male or Female. Someone listed as a child in a household or under Family shows as Son or Daughter.",
    );
  });

  it("saves a trimmed title, a suffix as typed and a chosen gender", async () => {
    const form = await mount();
    await form.type("title", "  Dr. ");
    await form.type("suffix", "MD");
    const female = [...document.querySelectorAll("button[aria-pressed]")].find((b) => b.textContent === "Female");
    await act(async () => (female as HTMLElement).click());
    await form.submit();

    expect(update).toHaveBeenCalledWith(expect.objectContaining({ title: "Dr.", suffix: "MD", gender: "female" }));
  });

  it("saves a cleared title and suffix as no value", async () => {
    const form = await mount({ title: "Pastor", suffix: "Jr." });
    await form.type("title", "  ");
    await form.type("suffix", "");
    await form.submit();

    expect(update).toHaveBeenCalledWith(expect.objectContaining({ title: null, suffix: null }));
  });

  it("shows the notice to someone editing another household member, not to an admin", async () => {
    await mount({}, { editingOther: true });
    expect(document.body.textContent).toContain("Everything you add here shows in the directory, except a birth year, which can only go into a phone contact someone saves.");
    await act(async () => root.unmount());
    document.body.innerHTML = "";

    await mount({}, { isAdmin: true });
    expect(document.body.textContent).not.toContain("Everything you add here shows in the directory, except a birth year, which can only go into a phone contact someone saves.");
  });

  it("says what the directory setting leaves visible, in the words for whose profile it is", async () => {
    await mount();
    expect(document.body.textContent).toContain("Hide my details from the directory");
    expect(document.body.textContent).toContain("People in your groups still see your name and photo");
    await act(async () => root.unmount());
    document.body.innerHTML = "";
    await mount({}, { editingOther: true });
    expect(document.body.textContent).toContain("Hide details from the directory");
    expect(document.body.textContent).toContain("People in their groups still see their name and photo");
  });

  it("says that family links stop showing with it, in the words for whose profile it is", async () => {
    const own = "Your family links don't show while you are hidden.";
    const other = "Their family links don't show while they are hidden.";
    await mount();
    expect(document.body.textContent).toContain(own);
    expect(document.body.textContent).not.toContain(other);
    for (const props of [{ editingOther: true }, { isAdmin: true }]) {
      await act(async () => root.unmount());
      document.body.innerHTML = "";
      await mount({}, props);
      expect(document.body.textContent).toContain(other);
      expect(document.body.textContent).not.toContain(own);
    }
  });

  it("words the email setting for whoever the profile belongs to", async () => {
    await mount();
    expect(document.body.textContent).toContain("Hide my email from the directory");
    await act(async () => root.unmount());
    document.body.innerHTML = "";

    await mount({}, { isAdmin: true });
    expect(document.body.textContent).toContain("Hide email from the directory");
    expect(document.body.textContent).not.toContain("Hide my email");
  });

  it("leaves the Email field out for someone editing another household member", async () => {
    await mount({ email: null }, { editingOther: true });
    expect(document.querySelector("#email")).toBeNull();
    expect(document.querySelector("#hide_email")).not.toBeNull();
    await act(async () => root.unmount());
    document.body.innerHTML = "";

    await mount({}, { isAdmin: true });
    expect(document.querySelector("#email")).not.toBeNull();
    await act(async () => root.unmount());
    document.body.innerHTML = "";

    await mount();
    expect(document.querySelector("#email")).not.toBeNull();
  });

  it("shows initials from the preferred name, like the directory", async () => {
    await mount({ first_name: "Augusta", preferred_name: "Gussie", last_name: "Lovelace" });
    expect(document.querySelector('[data-slot="avatar-fallback"]')?.textContent).toBe("GL");
  });

  it("makes an admin enter an email", async () => {
    const form = await mount({ email: "" }, { isAdmin: true });
    await form.submit();

    expect(form.message("email")).toBe("Enter an email address.");
    expect(update).not.toHaveBeenCalled();
  });

  it("doesn't ask a member for an email, which isn't theirs to edit here", async () => {
    const form = await mount({ email: "" });
    await form.submit();

    expect(update).toHaveBeenCalledOnce();
  });

  it("sends no retired hide setting when the values they covered change", async () => {
    const form = await mount({ phone_mobile: "+15125550100", phone_work: "+15125550111" });
    await form.type("phone_mobile", "(512) 555-0199");
    await form.type("phone_work", "");
    await form.type("city", "Austin");
    await form.type("occupation", "Teacher");
    await form.submit();

    const written = update.mock.calls[0][0];
    expect(Object.keys(written).filter((k) => k.startsWith("hide_"))).toEqual(["hide_email"]);
  });

  it("saves when every field is valid", async () => {
    const form = await mount();
    await form.submit();

    expect(document.querySelector('[aria-invalid="true"]')).toBeNull();
    expect(update).toHaveBeenCalledOnce();
  });

  it("reloads the frame after a save, and not after a refused one", async () => {
    const form = await mount();
    await form.type("first_name", "");
    await form.submit();
    expect(refresh).not.toHaveBeenCalled();

    await form.type("first_name", "Ada");
    await form.submit();
    expect(refresh).toHaveBeenCalledOnce();
  });

  async function pickPhoto() {
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(input, "files", {
      configurable: true,
      value: [new File(["x"], "face.png", { type: "image/png" })],
    });
    await act(async () => void input.dispatchEvent(new Event("change", { bubbles: true })));
    await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).not.toBeNull());
  }
  // Resolves once the crop step has closed, so the upload behind Save has settled.
  async function press(label: "Cancel" | "Save photo") {
    await act(async () => {
      [...document.querySelectorAll("button")].find((b) => b.textContent === label)!.click();
    });
    await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
  }

  it("uploads nothing until the crop step saves, and nothing on cancel", async () => {
    await mount();
    await pickPhoto();
    expect(uploadImage).not.toHaveBeenCalled();

    await press("Cancel");
    expect(uploadImage).not.toHaveBeenCalled();

    vi.mocked(uploadImage).mockResolvedValueOnce("org/profiles/p1/avatar.jpg");
    await pickPhoto();
    await press("Save photo");
    expect(uploadImage).toHaveBeenCalledExactlyOnceWith(cropped, "avatar", "profiles/p1/avatar");
  });

  it("reloads the frame after a photo upload, and not after a failed one", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await mount();

    vi.mocked(uploadImage).mockRejectedValueOnce(new Error("refused"));
    await pickPhoto();
    await press("Save photo");
    expect(refresh).not.toHaveBeenCalled();

    vi.mocked(uploadImage).mockResolvedValueOnce("org/profiles/p1/avatar.png");
    await pickPhoto();
    await press("Save photo");
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("says the save failed when no row was written", async () => {
    written.rows = [];
    const onSaved = vi.fn();
    const form = await mount({}, { onSaved });
    await form.submit();

    expect(toast.error).toHaveBeenCalledWith("Couldn't save the profile. Try again.");
    expect(toast.success).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("says the save failed when the write errors", async () => {
    written.rows = null;
    written.error = { code: "XX000" };
    const onSaved = vi.fn();
    const form = await mount({ birth_month: 12, birth_day: 10 }, { onSaved });
    await form.choose("birth_month", "No date");
    await form.submit();

    expect(toast.error).toHaveBeenCalledWith("Couldn't save the profile. Try again.");
    expect(toast.success).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("leaves the claimed household record alone when the profile had no birthday to clear", async () => {
    const form = await mount({ birth_month: null, birth_day: null, birth_year: null });
    await form.submit();

    expect(toast.success).toHaveBeenCalledWith("Profile saved.");
    expect(claimedUpdate).not.toHaveBeenCalled();
  });

  it("leaves the claimed household record alone when the birthday is kept", async () => {
    const form = await mount();
    await form.submit();

    expect(toast.success).toHaveBeenCalledWith("Profile saved.");
    expect(claimedUpdate).not.toHaveBeenCalled();
  });

  it("keeps the profile's birthday when the claimed household record's can't be cleared, so a later save retries", async () => {
    written.claimedError = { code: "XX000" };
    const onSaved = vi.fn();
    const form = await mount({ birth_month: 12, birth_day: 10 }, { onSaved });
    await form.choose("birth_month", "No date");
    await form.submit();

    expect(toast.error).toHaveBeenCalledWith("Couldn't save the profile. Try again.");
    expect(toast.success).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it("says the save failed when the claimed household record can't be read back", async () => {
    written.claimedReadError = { code: "XX000" };
    const form = await mount({ birth_month: 12, birth_day: 10 });
    await form.choose("birth_month", "No date");
    await form.submit();

    expect(toast.error).toHaveBeenCalledWith("Couldn't save the profile. Try again.");
    expect(update).not.toHaveBeenCalled();
  });

  it("saves the profile and says the household still lists the birthday when the record's clear wrote nothing", async () => {
    written.claimedKept = [{ id: "fm1" }];
    const onSaved = vi.fn();
    const form = await mount({ birth_month: 12, birth_day: 10 }, { onSaved });
    await form.choose("birth_month", "No date");
    await form.submit();

    expect(update).toHaveBeenCalledWith(expect.objectContaining({ birth_month: null }));
    expect(toast.info).toHaveBeenCalledWith(
      "Profile saved. The household still lists this birthday. A church admin can remove it.",
    );
    expect(toast.success).not.toHaveBeenCalled();
    expect(onSaved).toHaveBeenCalledOnce();
  });

  it("clears the whole birthday for No date, on the profile and the household record it claimed", async () => {
    const form = await mount({ birth_month: 12, birth_day: 10, birth_year: 1990 });
    await form.choose("birth_month", "No date");

    expect((form.field("birth_day") as HTMLInputElement).value).toBe("");
    expect((form.field("birth_year") as HTMLInputElement).value).toBe("");
    expect(form.field("birth_month").querySelector('[data-slot="select-value"]')?.textContent).toBe("Month");

    await form.submit();
    const cleared = { birth_month: null, birth_day: null, birth_year: null };
    expect(update).toHaveBeenCalledWith(expect.objectContaining(cleared));
    expect(claimedUpdate).toHaveBeenCalledWith(cleared, "claimed_profile_id", "p1");
    expect(claimedUpdate.mock.invocationCallOrder[0]).toBeLessThan(update.mock.invocationCallOrder[0]);
    expect(toast.success).toHaveBeenCalledWith("Profile saved.");
  });
});

describe("ProfileForm copy about the person", () => {
  const household = { family_name: "Lovelace family", address_line1: "1 Main St" } as FamilyUnit;
  const own = [
    "My last name is different from my household's (Lovelace)",
    "My address is different from my household's",
    "Sharing what you do helps people in your groups find help from someone they know.",
  ];

  it("speaks to a person on their own profile", async () => {
    await mount({}, { family: household });
    for (const copy of own) expect(document.body.textContent).toContain(copy);
  });

  it("speaks about the person to a household member editing them", async () => {
    await mount({}, { editingOther: true });
    for (const copy of own) expect(document.body.textContent).not.toContain(copy);
    expect(document.body.textContent).toContain(
      "Sharing what they do helps people in their groups find help from someone they know.",
    );
  });

  it("speaks about the person to a church admin", async () => {
    await mount({}, { isAdmin: true });
    expect(document.body.textContent).toContain(
      "Sharing what they do helps people in their groups find help from someone they know.",
    );
    expect(document.body.textContent).not.toMatch(/\b(you|your|my)\b/i);
  });
});

describe("ProfileForm with details from the church's records", () => {
  const records: ProfileRecords = {
    settings: { name: "locked", phone_mobile: "member", birthday: "member" },
    values: {
      name: { state: "records", churchValue: { first_name: "Ada", last_name: "Lovelace" } },
      phone_mobile: { state: "changed", churchValue: { phone_mobile: "+15125550199" } },
      birthday: { state: "records", churchValue: { birth_month: 12, birth_day: 10, birth_year: null } },
    },
    noticeDue: false,
  };

  it("shows a locked name as text, managed by the church, and never sends it", async () => {
    const form = await mount({}, { records });
    expect(form.field("first_name").tagName).toBe("P");
    expect(document.body.textContent).toContain("Managed by your church");
    expect(document.querySelector("input#first_name")).toBeNull();
    await form.submit();
    const sent = update.mock.calls[0][0] as Record<string, unknown>;
    expect(sent).not.toHaveProperty("first_name");
    expect(sent).not.toHaveProperty("last_name");
    expect(sent).toHaveProperty("phone_mobile");
  });

  it("labels a value from the records, and offers the church's value back for one the member changed", async () => {
    await mount({ phone_mobile: "+15125550123" }, { records });
    expect(document.body.textContent).toContain("From your church's records");
    expect(document.body.textContent).toContain("Changed in two42");
    const button = [...document.querySelectorAll("button")].find((b) => b.textContent === "Use your church's value")!;
    await act(async () => button.click());
    expect(update).toHaveBeenCalledWith({ phone_mobile: "+15125550199" });
    expect((document.getElementById("phone_mobile") as HTMLInputElement).value).toBe("(512) 555-0199");
    expect(refresh).toHaveBeenCalled();
  });

  it("shows nothing about the records for a person with none", async () => {
    await mount();
    expect(document.body.textContent).not.toContain("church's records");
    expect(document.body.textContent).not.toContain("Managed by your church");
  });
});

describe("ProfileForm required fields", () => {
  it("opens with the legend, above the photo, and announces each starred field", async () => {
    await mount();
    expectRequiredConvention();
    expect(document.querySelector('[data-slot="required-legend"]')).not.toBeNull();
  });

  it("marks the email required for a church admin", async () => {
    const form = await mount({}, { isAdmin: true });
    expectRequiredConvention();
    expect(form.field("email").getAttribute("aria-required")).toBe("true");
  });

  const lockedName = {
    settings: { name: "locked" },
    values: { name: { state: "records", churchValue: { first_name: "Ada", last_name: "Lovelace" } } },
    noticeDue: false,
  } as const;

  it("shows no legend when the church's records lock the name", async () => {
    await mount({}, { records: lockedName });
    expectRequiredConvention();
    expect(document.querySelector('[data-slot="required-legend"]')).toBeNull();
  });

  it("keeps the legend for a church admin's required email when the records lock the name", async () => {
    const form = await mount({}, { isAdmin: true, records: lockedName });
    expect(form.field("first_name").tagName).toBe("P");
    expect(document.querySelector('[data-slot="required-legend"]')).not.toBeNull();
    expectRequiredConvention();
  });
});

describe("ProfileForm Remove photo", () => {
  const withPhoto = { avatar_url: "https://example.test/signed/avatar.jpg" };
  const button = (label: string) =>
    [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);

  async function removePhoto() {
    await act(async () => button("Remove photo")!.click());
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain("Remove your photo?");
    const confirm = [...dialog!.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Remove photo")!;
    await act(async () => confirm.click());
  }

  it("offers nothing to remove when there is no photo", async () => {
    await mount();
    expect(button("Change photo")).toBeDefined();
    expect(button("Remove photo")).toBeUndefined();
  });

  it("asks first, then deletes the stored image, clears the profile's photo and shows initials", async () => {
    vi.mocked(deleteImage).mockResolvedValueOnce({ removed: true });
    await mount(withPhoto);

    await act(async () => button("Remove photo")!.click());
    expect(deleteImage).not.toHaveBeenCalled();
    await removePhoto();

    expect(deleteImage).toHaveBeenCalledExactlyOnceWith("avatar", "profiles/p1/avatar");
    expect(update).toHaveBeenCalledWith({ avatar_url: null });
    expect(toast.success).toHaveBeenCalledWith("Photo removed.");
    expect(document.getElementById("profile-photo")?.textContent).toContain("AL");
    expect(button("Remove photo")).toBeUndefined();
    await vi.waitFor(() => expect(document.activeElement).toBe(button("Change photo")));
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("returns focus to Remove photo when the removal is cancelled", async () => {
    await mount(withPhoto);
    const remove = button("Remove photo")!;
    remove.focus();
    await act(async () => remove.click());
    const dialog = document.querySelector('[role="dialog"]')!;
    const cancel = [...dialog.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Cancel")!;
    await act(async () => cancel.click());

    expect(deleteImage).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
    await vi.waitFor(() => expect(document.activeElement).toBe(button("Remove photo")));
  });

  it("keeps the stored image and says so when the profile can't be cleared", async () => {
    written.rows = null;
    written.error = { code: "XX000" };
    await mount(withPhoto);
    await act(async () => button("Remove photo")!.click());
    await removePhoto();

    expect(deleteImage).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith("Couldn't remove the photo. Try again.");
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  });

  it("says so and lets the removal be retried when the stored image can't be deleted", async () => {
    vi.mocked(deleteImage).mockRejectedValueOnce(new Error("refused")).mockResolvedValueOnce({ removed: true });
    await mount(withPhoto);
    await act(async () => button("Remove photo")!.click());
    await removePhoto();

    expect(toast.error).toHaveBeenCalledWith("Couldn't remove the photo. Try again.");
    expect(document.getElementById("profile-photo")?.textContent).toContain("AL");
    expect(refresh).toHaveBeenCalledOnce();
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog).not.toBeNull();
    const confirm = [...dialog.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Remove photo")!;
    await act(async () => confirm.click());

    expect(deleteImage).toHaveBeenCalledTimes(2);
    expect(toast.success).toHaveBeenCalledWith("Photo removed.");
  });

  it("deletes only the person's own upload, never the church's photo", async () => {
    const records: ProfileRecords = {
      settings: { photo: "member" },
      values: { photo: { state: "records", churchValue: { avatar_url: "church.jpg" } } },
      noticeDue: false,
    };
    await mount(withPhoto, { records });
    await act(async () => button("Remove photo")!.click());
    await removePhoto();

    expect(deleteImage).toHaveBeenCalledExactlyOnceWith("avatar", "profiles/p1/avatar");
    expect(update).toHaveBeenCalledWith({ avatar_url: null });
    expect(toast.success).toHaveBeenCalledWith("Photo removed.");
  });
});

describe("ProfileForm more details", () => {
  const buttonNamed = (name: string) =>
    [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === name || b.getAttribute("aria-label") === name);
  const click = async (name: string) => {
    const found = buttonNamed(name);
    if (!found) throw new Error(`No button ${name}`);
    await act(async () => found.click());
  };

  it("shows only the Add buttons until something is added", async () => {
    await mount();
    for (const label of ["Add a work email", "Add a website", "Add a social profile", "Add how to say your name"]) {
      expect(buttonNamed(label)).toBeDefined();
    }
    for (const id of ["work_email", "website_url", "phonetic_first_name", "social_service_0"]) {
      expect(document.getElementById(id)).toBeNull();
    }
  });

  it("saves each detail added, with the link reduced to its username", async () => {
    const form = await mount();
    await click("Add a work email");
    await form.type("work_email", " ada@work.example ");
    await click("Add a website");
    await form.type("website_url", "https://ada.example");
    await form.choose("website_kind", "Business");
    await click("Add a social profile");
    await form.choose("social_service_0", "Instagram");
    await form.type("social_0", "https://www.instagram.com/ada.l/");
    await click("Add how to say your name");
    expect(document.body.textContent).toContain("For names people often get wrong, like Siobhan: shi-VAWN.");
    expect(document.querySelector("em")?.textContent).toBe("Siobhan: shi-VAWN");
    await form.type("phonetic_first_name", "AY-duh");
    await form.submit();

    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        work_email: "ada@work.example",
        website_url: "https://ada.example",
        website_kind: "business",
        social_profiles: { instagram: "ada.l" },
        phonetic_first_name: "AY-duh",
        phonetic_last_name: null,
      }),
    );
  });

  it("takes a service out of the list once it is added", async () => {
    const form = await mount({ social_profiles: { facebook: "ada" } });
    await click("Add a social profile");
    await act(async () => form.field("social_service_1").click());
    const options = [...document.querySelectorAll('[role="option"]')].map((o) => o.textContent);
    expect(options).not.toContain("Facebook");
    expect(options).toContain("Instagram");
  });

  it("refuses a link off the service's domain and a website that isn't https, without saving", async () => {
    const form = await mount();
    await click("Add a website");
    await form.type("website_url", "http://ada.example");
    await click("Add a social profile");
    await form.choose("social_service_0", "Facebook");
    await form.type("social_0", "https://facebook.com.evil.example/ada");
    await form.submit();

    expect(form.message("website_url")).toBe("Use an address that starts with https://.");
    expect(form.message("social_0")).toMatch(/^That link isn't on Facebook\./);
    expect(document.activeElement).toBe(form.field("website_url"));
    expect(update).not.toHaveBeenCalled();
  });

  it("clears a removed detail on save", async () => {
    const form = await mount({ work_email: "ada@work.example", website_url: "https://ada.example", website_kind: "website" });
    expect((form.field("work_email") as HTMLInputElement).value).toBe("ada@work.example");
    await click("Remove work email");
    await click("Remove website");
    await form.submit();

    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ work_email: null, website_url: null, website_kind: null, social_profiles: null }),
    );
    expect(buttonNamed("Add a work email")).toBeDefined();
  });

  it("shows the field the database refused", async () => {
    written.error = { code: "23514", message: 'new row violates check constraint "profiles_work_email_check"' } as never;
    const form = await mount({ work_email: "ada@work.example" });
    await form.submit();
    expect(form.message("work_email")).toBe("That isn't an email address.");
  });

  it("is left out, and left alone, when someone else edits the profile", async () => {
    const form = await mount({ work_email: "ada@work.example" }, { editingOther: true });
    expect(buttonNamed("Add a website")).toBeUndefined();
    await form.submit();
    expect(update).toHaveBeenCalledOnce();
    expect(Object.keys(update.mock.calls[0][0])).not.toContain("work_email");
  });
});

describe("ProfileForm Member since", () => {
  const TODAY = "2026-12-25";
  const groupB = { id: "gb", name: "Group B", since: { year: 2015, month: 9, day: null } };
  const groupC = { id: "gc", name: "Group C", since: null };
  const own = (...groups: OwnMemberSince["groups"]): { memberSince: OwnMemberSince } => ({
    memberSince: { today: TODAY, groups },
  });
  const valid = { first_name: "Ada", last_name: "Lovelace" };

  beforeEach(() => {
    rpc.mockClear();
    written.sinceError = null;
  });

  it("is left out of a form that is not the person's own My profile", async () => {
    await mount(valid, { isAdmin: true });
    expect(document.body.textContent).not.toContain("Member since");
  });

  it("shows one block for each group, with the saved date and the help text naming the group", async () => {
    const form = await mount(valid, own(groupB, groupC));
    expect([...document.querySelectorAll("legend")].map((l) => l.textContent)).toEqual([
      "Member sinceGroup B",
      "Member sinceGroup C",
    ]);
    expect((form.field("member_since_gb_year") as HTMLInputElement).value).toBe("2015");
    expect((form.field("member_since_gc_year") as HTMLInputElement).value).toBe("");
    expect(document.body.textContent).toContain(
      "When you started coming to Group B, even if that was before two42. Everyone in the group can see it. Choose No date to hide it.",
    );
    expect([...document.querySelectorAll("label")].map((l) => l.textContent)).toEqual(
      expect.arrayContaining(["Month", "Day (optional)", "Year"]),
    );
  });

  it("leaves the group's name out of the heading for a person with one group", async () => {
    await mount(valid, own(groupB));
    expect([...document.querySelectorAll("legend")].map((l) => l.textContent)).toEqual(["Member since"]);
  });

  it("says the date doesn't show while the person hides their details", async () => {
    await mount({ ...valid, is_unlisted: true }, own(groupB));
    expect(document.body.textContent).toContain("Your details are hidden from the directory, so this doesn't show there.");
    expect(document.body.textContent).not.toContain("When you started coming to Group B");
  });

  it("saves a changed date after the profile, and only for the group it changed in", async () => {
    const form = await mount(valid, own(groupB, groupC));
    await form.type("member_since_gb_day", "12");
    await form.submit();
    expect(rpc.mock.calls).toEqual([
      ["member_since_save", { _group_id: "gb", _profile_id: "p1", _year: 2015, _month: 9, _day: 12 }],
    ]);
    expect(update.mock.invocationCallOrder[0]).toBeLessThan(rpc.mock.invocationCallOrder[0]);
    expect(toast.success).toHaveBeenCalledWith("Profile saved.");

    await form.submit();
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("sets a date with no day for a group that had none", async () => {
    const form = await mount(valid, own(groupC));
    await form.choose("member_since_gc_month", "March");
    await form.type("member_since_gc_year", "2019");
    await form.submit();
    expect(rpc).toHaveBeenCalledWith("member_since_save", {
      _group_id: "gc",
      _profile_id: "p1",
      _year: 2019,
      _month: 3,
      _day: undefined,
    });
  });

  it("clears the date for No date", async () => {
    const form = await mount(valid, own(groupB));
    await form.choose("member_since_gb_month", "No date");
    expect((form.field("member_since_gb_year") as HTMLInputElement).value).toBe("");
    await form.submit();
    expect(rpc).toHaveBeenCalledWith("member_since_save", {
      _group_id: "gb",
      _profile_id: "p1",
      _year: undefined,
      _month: undefined,
      _day: undefined,
    });
  });

  it.each([
    ["member_since_gb_year", "", "Choose a month and enter a year."],
    ["member_since_gb_day", "31", "Enter a day that is in that month."],
    ["member_since_gb_year", "2027", "Enter a date that isn't in the future."],
  ])("marks %s for %j and saves nothing", async (id, value, message) => {
    const form = await mount(valid, own(groupB));
    await form.type(id, value);
    await form.submit();
    expect(form.message(id)).toBe(message);
    expect(document.activeElement).toBe(form.field(id));
    expect(update).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("shows a date the database refused on its field", async () => {
    written.sinceError = { code: "MS004" };
    const form = await mount(valid, own(groupB));
    await form.type("member_since_gb_year", "2016");
    await form.submit();
    expect(form.message("member_since_gb_year")).toBe("Enter a date that isn't in the future.");
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("says Member since was not saved when the save is refused for another reason, and tries again on the next save", async () => {
    written.sinceError = { code: "42501" };
    const form = await mount(valid, own(groupB));
    await form.type("member_since_gb_year", "2016");
    await form.submit();
    expect(toast.error).toHaveBeenCalledWith("Couldn't save Member since. Try again.");
    expect(toast.success).not.toHaveBeenCalled();

    written.sinceError = null;
    await form.submit();
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(toast.success).toHaveBeenCalledWith("Profile saved.");
  });

  it("leaves the dates alone when the profile itself was not saved", async () => {
    written.error = { code: "XX000" };
    const form = await mount(valid, own(groupB));
    await form.type("member_since_gb_year", "2016");
    await form.submit();
    expect(update).toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith("Couldn't save the profile. Try again.");

    written.rows = [];
    written.error = null;
    await form.submit();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("shows a group joined while the form was open, and saves a date for it", async () => {
    const form = await mount(valid, own(groupB));
    await act(async () =>
      root.render(createElement(ProfileForm, { profile: { ...profile, ...valid }, families: [], ...own(groupB, { ...groupC, since: { year: 2020, month: 2, day: null } }) })),
    );
    expect((form.field("member_since_gc_year") as HTMLInputElement).value).toBe("2020");
    await form.submit();
    expect(rpc).not.toHaveBeenCalled();
    await form.type("member_since_gc_year", "2019");
    await form.submit();
    expect(rpc.mock.calls).toEqual([
      ["member_since_save", { _group_id: "gc", _profile_id: "p1", _year: 2019, _month: 2, _day: undefined }],
    ]);
  });
});
