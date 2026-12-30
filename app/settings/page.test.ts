import { beforeEach, describe, expect, it, vi } from "vitest";

class RedirectSentinel extends Error {
  constructor(public readonly target: string) {
    super(`redirect:${target}`);
  }
}
vi.mock("@/lib/people/readHiddenPeople", () => ({ readHiddenPeople: async () => [] }));
vi.mock("next/navigation", () => ({
  redirect: (target: string) => {
    throw new RedirectSentinel(target);
  },
}));

vi.mock("@/lib/supabase/current-user", () => ({
  getOptionalUser: async () => ({ id: "user-1", email: "person@example.com" }),
}));

const profileResult = vi.fn();
let choicesResult: { data: object | null; error: { code: string } | null };
let choicesFor: unknown[];
let choicesColumns = "";
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => ({
      select: (columns: string) => ({
        eq: (...filter: unknown[]) => ({
          single: () => profileResult(),
          maybeSingle: async () => {
            choicesColumns = columns;
            choicesFor = [table, ...filter];
            return choicesResult;
          },
        }),
      }),
    }),
  }),
}));

const getPlatformAdmin = vi.fn();
vi.mock("@/lib/platform/access", () => ({
  getPlatformAdmin: () => getPlatformAdmin(),
}));

vi.mock("@/components/states/ErrorState", () => ({ ErrorState: () => null }));
vi.mock("./DisplayCard", () => ({ DisplayCard: () => null }));
vi.mock("./SignInSecurityCard", () => ({ SignInSecurityCard: () => null }));
vi.mock("./NotificationsCard", () => ({ NotificationsCard: () => null }));
vi.mock("./FeedbackCard", () => ({ FeedbackCard: () => null }));
vi.mock("./YourDataCard", () => ({ YourDataCard: () => null }));
vi.mock("./BlockedPeopleCard", () => ({ BlockedPeopleCard: () => null }));
vi.mock("@/lib/org", () => ({ resolveRequestOrgId: async () => "org-1" }));
const listBlockedPeople = vi.fn(async () => [{ id: "p-2", person: null }]);
vi.mock("@/lib/moderation/blockedPeople", () => ({
  listBlockedPeople: (...args: unknown[]) => listBlockedPeople(...(args as [])),
}));

const { SignInSecurityCard } = await import("./SignInSecurityCard");
const { DisplayCard } = await import("./DisplayCard");
const { FeedbackCard } = await import("./FeedbackCard");
const { NotificationsCard } = await import("./NotificationsCard");
const { YourDataCard } = await import("./YourDataCard");
const { BlockedPeopleCard } = await import("./BlockedPeopleCard");
const { ErrorState } = await import("@/components/states/ErrorState");
const { default: SettingsPage } = await import("./page");

type Node = { type?: unknown; props?: { children?: unknown } } | null | undefined | false;

/** Every element type in the rendered tree, without calling the components. */
function typesIn(node: unknown, found: unknown[] = []): unknown[] {
  if (Array.isArray(node)) {
    for (const child of node) typesIn(child, found);
    return found;
  }
  const element = node as Node;
  if (!element || typeof element !== "object") return found;
  found.push(element.type);
  return typesIn(element.props?.children, found);
}

const NO_PROFILE = { data: null, error: { code: "PGRST116", message: "no rows" } };

beforeEach(() => {
  profileResult.mockReset();
  getPlatformAdmin.mockReset();
  getPlatformAdmin.mockResolvedValue(null);
  listBlockedPeople.mockClear();
  choicesResult = { data: { push_reminders: true, email_reminders: false, push_new_events: false, email_new_events: true }, error: null };
  choicesFor = [];
});

/** Every element in the rendered tree whose type is `type`. */
function elementsOf(node: unknown, type: unknown, found: { props: Record<string, unknown> }[] = []) {
  if (Array.isArray(node)) {
    for (const child of node) elementsOf(child, type, found);
    return found;
  }
  const element = node as { type?: unknown; props?: Record<string, unknown> } | null;
  if (!element || typeof element !== "object") return found;
  if (element.type === type && element.props) found.push({ props: element.props });
  return elementsOf(element.props?.children, type, found);
}

describe("SettingsPage", () => {
  it("shows a member every card without asking the operator gate", async () => {
    profileResult.mockResolvedValue({
      data: { role: "member", email_announcements: true },
      error: null,
    });

    const types = typesIn(await SettingsPage());

    expect(types).toContain(SignInSecurityCard);
    expect(types).toContain(NotificationsCard);
    expect(types).toContain(YourDataCard);
    expect(getPlatformAdmin).not.toHaveBeenCalled();
  });

  it("hands the switches the member's own choices", async () => {
    profileResult.mockResolvedValue({ data: { role: "member", email_supper_club: false }, error: null });
    choicesResult = {
      data: {
        push_reminders: true,
        email_reminders: false,
        push_new_events: false,
        email_new_events: true,
        push_serving: false,
        push_supper_club: true,
        push_item_assignments: false,
        email_item_assignments: true,
        push_team_requests: true,
        email_team_requests: false,
        push_family_requests: true,
        email_family_requests: false,
      },
      error: null,
    };
    const [card] = elementsOf(await SettingsPage(), NotificationsCard);
    expect(choicesFor).toEqual(["notification_choices", "profile_id", "user-1"]);
    expect(card.props.initial).toMatchObject({
      push_reminders: true,
      email_reminders: false,
      email_supper_club: false,
      push_serving: false,
      push_supper_club: true,
    });
    expect(card.props.initial).toMatchObject({ push_new_events: false, email_new_events: true });
    expect(card.props.initial).toMatchObject({ push_item_assignments: false, email_item_assignments: true });
    expect(card.props.initial).toMatchObject({ push_team_requests: true, email_team_requests: false, push_family_requests: true, email_family_requests: false });
    expect(choicesColumns.split(", ")).toEqual(
      expect.arrayContaining([
        "push_new_events",
        "email_new_events",
        "push_item_assignments",
        "email_item_assignments",
        "push_team_requests",
        "email_team_requests",
        "push_family_requests",
        "email_family_requests",
      ]),
    );
  });

  it("says the switches couldn't be loaded rather than showing made-up ones", async () => {
    profileResult.mockResolvedValue({ data: { role: "member" }, error: null });
    choicesResult = { data: null, error: { code: "57014" } };
    vi.spyOn(console, "error").mockImplementation(() => {});
    const types = typesIn(await SettingsPage());
    expect(types).toContain(ErrorState);
    expect(types).not.toContain(NotificationsCard);
  });

  it("lists a member's blocked people, read for them in their own church", async () => {
    profileResult.mockResolvedValue({ data: { role: "member" }, error: null });

    const cards = elementsOf(await SettingsPage(), BlockedPeopleCard);

    expect(listBlockedPeople).toHaveBeenCalledWith(expect.anything(), "org-1", "user-1", []);
    expect(cards.map((c) => c.props.people)).toEqual([[{ id: "p-2", person: null }]]);
  });

  it("shows an operator with no profile the sign-in card, and no card that needs a profile", async () => {
    profileResult.mockResolvedValue(NO_PROFILE);
    getPlatformAdmin.mockResolvedValue({ id: "user-1" });

    const types = typesIn(await SettingsPage());

    expect(types).toContain(SignInSecurityCard);
    expect(types).not.toContain(NotificationsCard);
    expect(types).not.toContain(YourDataCard);
  });

  it("sends a person with no profile who is not an operator to Home", async () => {
    profileResult.mockResolvedValue(NO_PROFILE);

    await expect(SettingsPage()).rejects.toMatchObject({ target: "/dashboard" });
  });

  it("shows a person waiting for approval the display and sign-in cards alone", async () => {
    profileResult.mockResolvedValue({ data: { role: "pending" }, error: null });

    const types = typesIn(await SettingsPage());

    expect(types).toContain(SignInSecurityCard);
    expect(types).toContain(DisplayCard);
    for (const card of [NotificationsCard, BlockedPeopleCard, FeedbackCard, YourDataCard]) expect(types).not.toContain(card);
    expect(listBlockedPeople).not.toHaveBeenCalled();
  });

  it("does not treat a failed profile read as a missing profile", async () => {
    profileResult.mockResolvedValue({ data: null, error: { code: "57014", message: "timeout" } });
    getPlatformAdmin.mockResolvedValue({ id: "user-1" });

    await expect(SettingsPage()).rejects.toMatchObject({ target: "/dashboard" });
    expect(getPlatformAdmin).not.toHaveBeenCalled();
  });
});
