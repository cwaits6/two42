// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { EVENT_NOTICES_HELP, type NoticeChoices } from "@/lib/notifications/choices";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const update = vi.fn();
const filters: unknown[][] = [];

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    from: (table: string) => ({
      update: (row: unknown) => ({
        eq: (...filter: unknown[]) => {
          filters.push([table, ...filter]);
          return { select: () => update(row) };
        },
      }),
    }),
  }),
}));

const { NotificationsCard } = await import("./NotificationsCard");

let mounted: { root: Root; container: HTMLElement } | null = null;

beforeEach(() => {
  update.mockReset();
  filters.length = 0;
  vi.mocked(toast.error).mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  if (mounted) {
    act(() => mounted!.root.unmount());
    mounted.container.remove();
    mounted = null;
  }
});

async function mount() {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted = { root, container };
  await act(async () =>
    root.render(
      createElement(NotificationsCard, {
        userId: "u1",
        initial: INITIAL,
      })
    )
  );
  // The id is on the switch's own checkbox input.
  const control = (id: string) => container.querySelector<HTMLInputElement>(`#${id}`)!;
  const names = [...container.querySelectorAll("[role=switch]")].map((control) => control.getAttribute("aria-label"));
  return { container, control, names, isOn: (id: string) => control(id).checked };
}

// What a new member starts with.
const INITIAL: NoticeChoices = {
  push_new_events: true,
  email_new_events: true,
  push_reminders: true,
  email_reminders: false,
  push_requests: true,
  email_requests: false,
  push_changes: true,
  email_changes: true,
  push_host_messages: true,
  email_host_messages: true,
  push_answers: true,
  email_answers: false,
  push_item_assignments: true,
  email_item_assignments: true,
  push_announcements: true,
  push_serving: true,
  push_supper_club: true,
  push_team_requests: true,
  email_team_requests: true,
  push_family_requests: true,
  email_family_requests: true,
  email_group_announcements: true,
  email_announcements: true,
  email_supper_club: true,
};

describe("NotificationsCard", () => {
  it("names each switch by its row and column, with Family requests last", async () => {
    const { names, container } = await mount();
    expect(names).toEqual([
      "New events, Push",
      "New events, Email",
      "Reminders, Push",
      "Reminders, Email",
      "Requests to answer, Push",
      "Requests to answer, Email",
      "Changes and cancellations, Push",
      "Changes and cancellations, Email",
      "Messages from hosts, Push",
      "Messages from hosts, Email",
      "Answers to events you host, Push",
      "Answers to events you host, Email",
      "Items and jobs a host gives you, Push",
      "Items and jobs a host gives you, Email",
      "Serving reminders and open dates, Push",
      "Serving reminders and open dates, Email",
      "Requests to join a team, Push",
      "Requests to join a team, Email",
      "Supper club, Push",
      "Supper club, Email",
      "Announcements, Push",
      "Announcements, Email",
      "Family requests, Push",
      "Family requests, Email",
    ]);
    expect(container.textContent).not.toContain("Messages,");
  });

  it("says once what push needs, above the rows it covers and so before Announcements", async () => {
    const { container } = await mount();
    const text = container.textContent ?? "";
    expect(text.split(EVENT_NOTICES_HELP)).toHaveLength(2);
    expect(text.indexOf(EVENT_NOTICES_HELP)).toBeLessThan(text.indexOf("Events"));
    expect(text.indexOf("Supper club")).toBeLessThan(text.lastIndexOf("Announcements"));
  });

  it("puts serving and Supper club under their own heading, with what stays email only", async () => {
    const { container } = await mount();
    const headings = [...container.querySelectorAll("h3")].map((h) => h.textContent);
    expect(headings).toEqual(["Events", "Serving and Supper club"]);
    const list = container.querySelector('ul[aria-labelledby="serving-notices"]')!;
    expect([...list.querySelectorAll("li")].map((li) => li.textContent)).toEqual([
      'Serving reminders and open dates"You\'re serving" goes only by email, with a calendar file.',
      "Requests to join a team" +
        "When someone asks to join a team you can approve for, and when your own request is answered. The only email is the one that says you're approved.",
      "Supper club",
    ]);
  });

  it("shows both switches for requests to join a team on, as they start", async () => {
    const { isOn } = await mount();
    expect(isOn("push_team_requests")).toBe(true);
    expect(isOn("email_team_requests")).toBe(true);
  });

  it("puts Family requests after Announcements, under no heading, with both switches on", async () => {
    const { container, isOn } = await mount();
    const last = [...container.querySelectorAll("ul")].at(-1)!;
    expect(last.hasAttribute("aria-labelledby")).toBe(false);
    expect([...last.querySelectorAll("li")].map((li) => li.textContent)).toEqual([
      "Announcements",
      "Family requestsWhen someone adds you as a parent or a child, and when they accept your request.",
    ]);
    expect(isOn("push_family_requests")).toBe(true);
    expect(isOn("email_family_requests")).toBe(true);
  });

  it.each(["push_serving", "push_supper_club", "push_team_requests", "email_team_requests", "push_family_requests", "email_family_requests"])("saves %s with the person's other choices", async (choice) => {
    update.mockResolvedValue({ data: [{ org_id: "o1" }], error: null });
    const { control, isOn } = await mount();
    await act(async () => control(choice).click());
    expect(update.mock.calls).toEqual([[{ [choice]: false }]]);
    expect(filters).toEqual([["notification_choices", "profile_id", "u1"]]);
    expect(isOn(choice)).toBe(false);
  });

  it("puts New events first under Events, and says what it is for under its label", async () => {
    const { container } = await mount();
    const [first, second] = [...container.querySelectorAll('ul[aria-labelledby="event-notices"] > li')];
    expect(first.textContent).toBe(
      "New eventsWhen someone adds an event to one of your groups. If you get the notification, you don't get the email.",
    );
    expect(second.textContent).toBe("Reminders");
    const text = container.textContent!;
    expect(text.indexOf(EVENT_NOTICES_HELP)).toBeLessThan(text.indexOf("New events"));
  });

  it("saves each New events choice on its own, leaving the event switches as they were", async () => {
    update.mockResolvedValue({ data: [{ org_id: "o1" }], error: null });
    const { control, isOn } = await mount();
    await act(async () => control("push_new_events").click());
    await act(async () => control("email_new_events").click());
    expect(update.mock.calls).toEqual([[{ push_new_events: false }], [{ email_new_events: false }]]);
    expect(filters).toEqual([["notification_choices", "profile_id", "u1"], ["notification_choices", "profile_id", "u1"]]);
    for (const [choice, on] of Object.entries(INITIAL)) {
      expect([choice, isOn(choice)]).toEqual([choice, choice.endsWith("new_events") ? false : on]);
    }
  });

  it("saves each choice of Items and jobs a host gives you on its own, last under Events", async () => {
    update.mockResolvedValue({ data: [{ org_id: "o1" }], error: null });
    const { container, control, isOn } = await mount();
    const rows = [...container.querySelectorAll('ul[aria-labelledby="event-notices"] > li')];
    expect(rows.at(-1)?.textContent).toBe("Items and jobs a host gives you");
    await act(async () => control("push_item_assignments").click());
    expect(update.mock.calls).toEqual([[{ push_item_assignments: false }]]);
    expect(filters).toEqual([["notification_choices", "profile_id", "u1"]]);
    expect(isOn("push_item_assignments")).toBe(false);
    expect(isOn("email_item_assignments")).toBe(true);
    await act(async () => control("email_item_assignments").click());
    expect(update.mock.calls[1]).toEqual([{ email_item_assignments: false }]);
    expect(filters[1]).toEqual(["notification_choices", "profile_id", "u1"]);
  });

  it("shows the choices as saved", async () => {
    const { isOn } = await mount();
    for (const [choice, on] of Object.entries(INITIAL)) expect([choice, isOn(choice)]).toEqual([choice, on]);
  });

  it("saves an event choice on the person's own row and leaves its other channel alone", async () => {
    update.mockResolvedValue({ data: [{ org_id: "o1" }], error: null });
    const { control, isOn } = await mount();
    await act(async () => control("push_reminders").click());
    expect(update.mock.calls).toEqual([[{ push_reminders: false }]]);
    expect(filters).toEqual([["notification_choices", "profile_id", "u1"]]);
    expect(isOn("push_reminders")).toBe(false);
    expect(isOn("email_reminders")).toBe(false);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it.each(["email_group_announcements", "email_announcements", "email_supper_club"])(
    "saves %s where it has always been",
    async (choice) => {
      update.mockResolvedValue({ data: [{ org_id: "o1" }], error: null });
      const { control, isOn } = await mount();
      await act(async () => control(choice).click());
      expect(update.mock.calls).toEqual([[{ [choice]: false }]]);
      expect(filters).toEqual([["profiles", "id", "u1"]]);
      expect(isOn("push_announcements")).toBe(true);
    },
  );

  it.each([
    ["changes no row", { data: [], error: null }],
    ["fails", { data: null, error: { message: "denied" } }],
  ])("goes back and says so when the save %s", async (_what, result) => {
    update.mockResolvedValue(result);
    const { control, isOn } = await mount();
    await act(async () => control("email_requests").click());
    expect(isOn("email_requests")).toBe(false);
    expect(toast.error).toHaveBeenCalledExactlyOnceWith("Couldn't save your notification setting. Try again.");
  });
});
