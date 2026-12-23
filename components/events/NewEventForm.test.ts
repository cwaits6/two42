// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { expectRequiredConvention } from "@/components/ui/requiredFields.testing";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const push = vi.fn();
const insert = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
  useSearchParams: () => new URLSearchParams("date=2026-11-05"),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/components/ui/select", () => import("@/components/ui/select.mock"));
vi.mock("@/components/GoogleMapsScript", () => ({ GoogleMapsScript: () => null }));
vi.mock("@/components/events/LocationInput", () => ({
  LocationInput: ({ id, name }: { id: string; name: string }) => createElement("input", { id, name }),
}));
// The real field is a listbox jsdom cannot open; this stands in for a choice.
vi.mock("@/components/events/ReminderField", () => ({
  ReminderField: ({ value, onChange, groupOff }: { value: number; onChange: (days: number) => void; groupOff: boolean }) =>
    createElement("button", {
      type: "button",
      id: "reminder",
      "data-value": value,
      "data-group-off": groupOff,
      onClick: () => onChange(0),
    }),
}));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) },
    from: () => ({ insert: (row: unknown) => ({ select: () => ({ single: () => insert(row) }) }) }),
  }),
}));

const { NewEventForm } = await import("./NewEventForm");

let mounted: { root: Root; container: HTMLElement } | null = null;

beforeEach(() => {
  push.mockReset();
  insert.mockReset();
  vi.mocked(toast.error).mockReset();
});

afterEach(() => {
  if (mounted) {
    act(() => mounted!.root.unmount());
    mounted.container.remove();
    mounted = null;
  }
});

async function mount(groupReminders = { enabled: true, defaultDays: 1 }) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted = { root, container };
  await act(async () =>
    root.render(
      createElement(NewEventForm, {
        groupId: "g1",
        groupName: "Group",
        orgId: "o1",
        calendarId: "c1",
        timeZone: "America/Chicago",
        groupSharing: null,
        groupReminders,
      })
    )
  );
  const input = (id: string) => container.querySelector<HTMLInputElement>(`#${id}`)!;
  const type = async (id: string, value: string) => {
    const el = input(id);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value);
    await act(async () => el.dispatchEvent(new Event("input", { bubbles: true })));
  };
  const submit = () =>
    act(async () =>
      container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))
    );
  const reminder = container.querySelector<HTMLButtonElement>("#reminder")!;
  return { input, type, submit, reminder };
}

describe("NewEventForm", () => {
  it("lands on the new event after it is added", async () => {
    insert.mockResolvedValue({ data: { id: "e1" }, error: null });
    const { type, submit } = await mount();
    await type("title", "Supper");
    await submit();
    expect(insert).toHaveBeenCalledOnce();
    expect(push).toHaveBeenCalledWith("/g/g1/calendar/e1");
  });

  it("saves the group's default reminder when it is not changed", async () => {
    insert.mockResolvedValue({ data: { id: "e1" }, error: null });
    const { type, submit, reminder } = await mount({ enabled: false, defaultDays: 7 });
    expect(reminder.dataset.groupOff).toBe("true");
    await type("title", "Supper");
    await submit();
    expect(insert.mock.calls[0][0]).toMatchObject({ reminder_days_before: 7 });
  });

  it("saves the reminder the leader chose", async () => {
    insert.mockResolvedValue({ data: { id: "e1" }, error: null });
    const { type, submit, reminder } = await mount();
    await act(async () => reminder.click());
    await type("title", "Supper");
    await submit();
    expect(insert.mock.calls[0][0]).toMatchObject({ reminder_days_before: 0 });
  });

  it("lets the group see who's coming unless it is turned off, and asks only with RSVPs", async () => {
    insert.mockResolvedValue({ data: { id: "e1" }, error: null });
    const { input, type, submit } = await mount();
    await type("title", "Supper");
    const field = () => mounted!.container.querySelector<HTMLElement>('[aria-describedby="show_attendee_list-help"]');
    expect(field()!.getAttribute("role")).toBe("switch");
    expect(field()!.getAttribute("aria-checked")).toBe("true");
    await submit();
    expect(insert.mock.calls[0][0]).toMatchObject({ show_attendee_list: true });
    await act(async () => field()!.click());
    await submit();
    expect(insert.mock.calls[1][0]).toMatchObject({ show_attendee_list: false });
    await act(async () => input("is_rsvp_enabled").click());
    expect(field()).toBeNull();
  });

  it("stays on the form and says so when the insert fails", async () => {
    insert.mockResolvedValue({ data: null, error: { message: "denied" } });
    const { type, submit } = await mount();
    await type("title", "Supper");
    await submit();
    expect(push).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledOnce();
  });

  it("moves focus to the end time when it is before the start, without saving", async () => {
    const { input, type, submit } = await mount();
    await type("title", "Supper");
    await type("end_time", "2026-11-05T08:00");
    await submit();
    expect(insert).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(input("end_time"));
    expect(input("end_time").getAttribute("aria-invalid")).toBe("true");
  });
});

describe("NewEventForm head counts", () => {
  const OFF = { ask_head_counts: false, allow_others: false, others_limit: 1, ask_childcare: false };

  it("saves them off unless the leader turns them on", async () => {
    insert.mockResolvedValue({ data: { id: "e1" }, error: null });
    const { type, submit } = await mount();
    await type("title", "Supper");
    await submit();
    expect(insert.mock.calls[0][0]).toMatchObject(OFF);
  });

  it("saves what the leader turned on", async () => {
    insert.mockResolvedValue({ data: { id: "e1" }, error: null });
    const { input, type, submit } = await mount();
    expect(input("allow_others")).toBeNull();
    for (const id of ["ask_head_counts", "allow_others", "ask_childcare"]) await act(async () => input(id).click());
    await act(async () => document.querySelector<HTMLElement>('button[aria-label="Increase Others per answer"]')!.click());
    await type("title", "Supper");
    await submit();
    expect(insert.mock.calls[0][0]).toMatchObject({
      ask_head_counts: true,
      allow_others: true,
      others_limit: 2,
      ask_childcare: true,
    });
  });
});

describe("NewEventForm required fields", () => {
  const pick = (label: string) =>
    act(async () => [...document.querySelectorAll("button")].find((b) => b.textContent === label)!.click());

  it("marks each required field, including the repeat end while it is shown", async () => {
    const { input } = await mount();
    expectRequiredConvention(mounted!.container);
    await act(async () => input("is_recurring").click());
    for (const ends of ["After a number of times", "On a date"]) {
      await pick(ends);
      expectRequiredConvention(mounted!.container);
    }
    expect(input("recurrence_until").getAttribute("aria-required")).toBe("true");
  });
});
