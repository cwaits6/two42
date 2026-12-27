// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SHOW_ATTENDEES_LABEL } from "@/lib/events/attendees";
import { SHOW_AS_HOST_HELP, SHOW_AS_HOST_LABEL, WHOLE_EVENT_LINE } from "@/lib/events/coHosts";
import type { EventQuestion } from "@/lib/events/questions";
import type { Event } from "@/lib/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const update = vi.fn();
const insert = vi.fn();
const remove = vi.fn();
const rpc = vi.fn();
const refresh = vi.fn();
/** What the form is told can still be cancelled. */
let targets: ("event" | "date" | "series")[] = [];
/** The error a write of the event gets, and the row a later read finds. */
let writeError: { code: string } | null = null;
let stored: object | null = null;
const said = vi.fn();
const warned = vi.fn();
const replace = vi.fn();
const push = vi.fn();
/** The rows an update lands on; none is a failed save. */
let landed: { id: string }[] = [{ id: "e1" }];
/** Each write in the order it was made. */
let order: string[] = [];
let search = new URLSearchParams();
type SectionProps = { coHosts: { id: string }[] | null; canChange: boolean; onChange: (change: (held: { id: string }[]) => { id: string }[]) => void };
let section: SectionProps | null = null;
/** The viewer's own setting when they made the event; null for anyone else. */
let showAsHost: boolean | null = null;
type Person = { id: string; first_name: string; last_name: string; preferred_name: null; suffix: null };
const HOSTS: Person[] = [
  { id: "u2", first_name: "Zoe", last_name: "Young", preferred_name: null, suffix: null },
  { id: "u1", first_name: "Ruth", last_name: "Bell", preferred_name: null, suffix: null },
];
const NO_THERE = { parking: null, entrance: null, accessibility: null, contact_profile_id: null } as {
  parking: string | null;
  entrance: string | null;
  accessibility: string | null;
  contact_profile_id: string | null;
};
/** The whole event's four "Getting there" values, and who can be its contact; null when a read failed. */
let there: typeof NO_THERE | null = NO_THERE;
let contactChoices: Person[] | null = HOSTS;
/** Each filter a write was given, in order. */
let filters: [string, string][] = [];

vi.mock("@/components/ui/select", () => import("@/components/ui/select.mock"));

const { checkTell, actAndTell } = vi.hoisted(() => ({ checkTell: vi.fn(), actAndTell: vi.fn() }));
vi.mock("@/lib/events/tellActions", () => ({
  checkTell,
  actAndTell,
  saveDateOnly: async (_client: unknown, id: string, date: string, change: object) => {
    insert({ id, date, ...change });
    return writeError ? { ok: false, code: writeError.code } : { ok: true };
  },
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace, refresh }),
  useSearchParams: () => search,
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: (line: string) => said(line), info: vi.fn(), warning: (line: string) => warned(line) } }));
vi.mock("@/components/GoogleMapsScript", () => ({ GoogleMapsScript: () => null }));
vi.mock("@/components/events/LocationInput", () => ({
  LocationInput: ({ id, name, value, onChange }: { id: string; name: string; value: string; onChange: (value: string) => void }) =>
    createElement("input", { id, name, value, onChange: (e: { target: { value: string } }) => onChange(e.target.value) }),
}));
// The real field is a listbox jsdom cannot open; this stands in for a choice.
vi.mock("@/components/events/ReminderField", () => ({
  ReminderField: ({ onChange, hasReplyBy }: { onChange: (days: number) => void; hasReplyBy: boolean }) =>
    createElement("button", { type: "button", id: "reminder", "data-has-reply-by": hasReplyBy, onClick: () => onChange(0) }),
}));
// The dialog's own choices are covered by its test; this stands in for confirming it.
vi.mock("./CoHostsSection", () => ({
  CoHostsSection: (props: SectionProps) => {
    section = props;
    return createElement("h2", null, "Co-hosts");
  },
}));
vi.mock("./DeleteEventDialog", () => ({
  DeleteEventDialog: ({ onDeleteAll }: { onDeleteAll: (tell: null) => Promise<void> }) =>
    createElement("button", { type: "button", id: "confirm-delete", onClick: () => onDeleteAll(null) }),
}));
vi.mock("@/components/ui/select", () => import("@/components/ui/select.mock"));
vi.mock("@/lib/supabase/client", () => {
  const chain = {
    eq: (column: string, value: string) => {
      filters.push([column, value]);
      return chain;
    },
    not: () => chain,
    select: async () => ({ data: landed, error: writeError }),
  };
  const reading = { eq: () => reading, maybeSingle: async () => ({ data: stored }) };
  return {
    createClient: () => ({
      auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) },
      rpc: async (fn: string, args: unknown) => {
        order.push(fn);
        return rpc(fn, args) ?? { error: null };
      },
      from: () => ({
        select: () => reading,
        update: (row: unknown) => {
          order.push("update");
          update(row);
          return chain;
        },
        delete: () => {
          remove();
          return chain;
        },
      }),
    }),
  };
});

// The crop step has its own test; this stands in for a crop to a Card.
const { uploadImage } = vi.hoisted(() => ({ uploadImage: vi.fn() }));
vi.mock("@/lib/storage/upload", () => ({ uploadImage }));
vi.mock("@/components/events/CoverPhotoCropStep", () => ({
  CoverPhotoCropStep: ({ onSave, onClosed }: { onSave: (file: File, shape: string) => void; onClosed: () => void }) =>
    createElement("button", {
      type: "button",
      id: "crop",
      onClick: () => {
        onSave(new File(["crop"], "cover.jpg"), "card");
        onClosed();
      },
    }),
}));
async function pickPhoto(container: HTMLElement) {
  URL.createObjectURL = () => "blob:cropped";
  URL.revokeObjectURL = () => {};
  const field = container.querySelector<HTMLInputElement>('[data-testid="cover-photo-input"]')!;
  Object.defineProperty(field, "files", { configurable: true, value: [new File(["x"], "p.png")] });
  await act(async () => field.dispatchEvent(new Event("change", { bubbles: true })));
  await act(async () => container.querySelector<HTMLElement>("#crop")!.click());
}

const { EditEventForm } = await import("./EditEventForm");

// A one-off event that kept only its location out, leaving the rest to the group.
const event = {
  id: "e1",
  group_id: "g1",
  title: "Supper",
  description: null,
  location: null,
  start_time: "2026-11-05T18:00:00.000Z",
  end_time: null,
  is_rsvp_enabled: false,
  show_attendee_list: false,
  series_id: null,
  recurrence_frequency: null,
  meeting_url: null,
  meeting_id: null,
  meeting_passcode: null,
  meeting_show_on_dashboard: true,
  meeting_lead_minutes: 15,
  calendar_meeting_details: null,
  calendar_event_notes: null,
  calendar_event_location: false,
  reminder_days_before: 2,
} as unknown as Event;

let mounted: { root: Root; container: HTMLElement } | null = null;

beforeEach(() => {
  update.mockReset();
  insert.mockReset();
  remove.mockReset();
  rpc.mockReset();
  refresh.mockReset();
  said.mockReset();
  replace.mockReset();
  push.mockReset();
  warned.mockReset();
  checkTell.mockReset().mockResolvedValue("nobody");
  actAndTell.mockReset().mockResolvedValue({ ok: true, missed: false });
  order = [];
  targets = [];
  writeError = null;
  stored = null;
  landed = [{ id: "e1" }];
  search = new URLSearchParams();
  showAsHost = null;
  there = NO_THERE;
  contactChoices = HOSTS;
  filters = [];
});

afterEach(() => {
  if (mounted) {
    act(() => mounted!.root.unmount());
    mounted.container.remove();
    mounted = null;
  }
});

type Questions = { asked: EventQuestion[]; answeredIds: string[] };
const NO_QUESTIONS: Questions = { asked: [], answeredIds: [] };

async function mount(shown: Event = event, canDelete = true, asks: Questions | null = NO_QUESTIONS, messagesOn = false) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted = { root, container };
  const render = (coHosts: { id: string; person: null }[] | null, questions: Questions | null = asks, current: Event = shown) =>
    act(async () =>
      root.render(
        createElement(EditEventForm, {
          groupId: "g1",
          event: current,
          timeZone: "America/Chicago",
          groupSharing: { joinDetails: false, notes: true, location: true },
          groupRemindersOff: false,
          coHosts,
          showAsHost,
          questions,
          canDelete,
          cancelChoices: { eventId: shown.series_id ?? shown.id, date: "2026-11-05", dateLabel: "Thursday, November 5", targets },
          messagesOn,
          gettingThere: there,
          contactChoices,
        })
      )
    );
  await render(shown.series_id ? null : []);
  const submit = () =>
    act(async () =>
      container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))
    );
  return { container, submit, render };
}

const pickScope = (container: HTMLElement, scope: "This date only" | "Every date") =>
  act(async () => [...container.querySelectorAll("button")].find((b) => b.textContent === scope)!.click());

describe("EditEventForm show me as a host", () => {
  it("leaves a choice made elsewhere alone when a refresh brings it in", async () => {
    showAsHost = true;
    const { submit, render } = await mount();
    showAsHost = false;
    await render([]);
    await submit();
    expect(update).toHaveBeenCalledOnce();
    expect(update.mock.calls[0][0]).not.toHaveProperty("show_maker_as_host");
  });
});

describe("EditEventForm chat", () => {
  const ASKS = { ...event, is_rsvp_enabled: true, show_attendee_list: true, chat_enabled: true } as Event;
  const field = () => mounted!.container.querySelector<HTMLElement>('[aria-describedby="chat_enabled-help"]');
  const saved = () => update.mock.calls.at(-1)![0] as Record<string, unknown>;
  const open = (over: Partial<Event> = {}, messagesOn = true) =>
    mount({ ...ASKS, ...over } as Event, false, NO_QUESTIONS, messagesOn);

  it("shows the saved choice to a co-host, who can turn it off", async () => {
    const { submit } = await open();
    expect(field()!.getAttribute("aria-checked")).toBe("true");
    await act(async () => field()!.click());
    await submit();
    expect(saved()).toMatchObject({ chat_enabled: false });
  });

  it("keeps the saved choice when the same save hides who's coming", async () => {
    const { container, submit } = await open();
    await act(async () => container.querySelector<HTMLElement>('[aria-describedby="show_attendee_list-help"]')!.click());
    expect(field()!.getAttribute("aria-checked")).toBe("false");
    await submit();
    expect(saved()).toMatchObject({ show_attendee_list: false });
    expect(saved()).not.toHaveProperty("chat_enabled");
  });

  it.each([
    ["with Messages off", {}, false],
    ["without RSVPs", { is_rsvp_enabled: false }, true],
    ["on a repeating event", { recurrence_frequency: "weekly" }, true],
    ["on one of its dates", { series_id: "s1", series_occurrence_date: "2026-11-05T18:00:00.000Z" }, true],
  ] as [string, Partial<Event>, boolean][])("has no setting %s, and saves nothing about it", async (_name, over, messagesOn) => {
    const { submit } = await open(over, messagesOn);
    expect(field()).toBeNull();
    await submit();
    expect(saved()).not.toHaveProperty("chat_enabled");
  });
});

describe("EditEventForm calendar subscriptions", () => {
  it("leaves an event's choices alone when the section is not changed", async () => {
    const { submit } = await mount();
    await submit();
    expect(update).toHaveBeenCalledOnce();
    const row = update.mock.calls[0][0] as Record<string, unknown>;
    expect(row).not.toHaveProperty("calendar_meeting_details");
    expect(row).not.toHaveProperty("calendar_event_notes");
    expect(row).not.toHaveProperty("calendar_event_location");
  });

  it("saves all three once the leader changes the section", async () => {
    const { container, submit } = await mount();
    const notes = container.querySelector<HTMLElement>("#share-notes")!;
    await act(async () => notes.click());
    await submit();
    expect(update.mock.calls[0][0]).toMatchObject({
      calendar_meeting_details: false,
      calendar_event_notes: false,
      calendar_event_location: false,
    });
  });

  it("goes back to following the group", async () => {
    const { container, submit } = await mount();
    const back = [...container.querySelectorAll("button")].find(
      (b) => b.textContent === "Use the group's settings"
    )!;
    await act(async () => back.click());
    await submit();
    expect(update.mock.calls[0][0]).toMatchObject({
      calendar_meeting_details: null,
      calendar_event_notes: null,
      calendar_event_location: null,
    });
  });
});

describe("EditEventForm reminder", () => {
  it("keeps the event's choice when it is not changed", async () => {
    const { submit } = await mount();
    await submit();
    expect(update.mock.calls[0][0]).toMatchObject({ reminder_days_before: 2 });
  });

  it("saves the choice the leader made", async () => {
    const { container, submit } = await mount();
    await act(async () => container.querySelector<HTMLElement>("#reminder")!.click());
    await submit();
    expect(update.mock.calls[0][0]).toMatchObject({ reminder_days_before: 0 });
  });

  it("offers no choice on a moved date and saves none: it follows its series", async () => {
    const { container, submit } = await mount({
      ...event,
      series_id: "s1",
      series_occurrence_date: "2026-11-05T18:00:00.000Z",
    } as Event);
    expect(container.querySelector("#reminder")).toBeNull();
    await submit();
    expect(update.mock.calls[0][0]).not.toHaveProperty("reminder_days_before");
  });
});

// A date of a weekly series saved on its own, with a meeting link it can no longer use.
const moved = {
  ...event,
  series_id: "s1",
  series_occurrence_date: "2026-11-05T18:00:00.000Z",
  meeting_url: "not a link",
} as unknown as Event;

describe("EditEventForm on a moved date", () => {
  it("offers no online meeting and saves none: it follows its series", async () => {
    const { container, submit } = await mount(moved);
    expect(container.querySelector("#meeting_url")).toBeNull();
    await submit();
    expect(update).toHaveBeenCalledOnce();
    const row = update.mock.calls[0][0] as Record<string, unknown>;
    expect(Object.keys(row).filter((key) => key.startsWith("meeting_"))).toEqual([]);
  });

  it("shows the whole-event line and no Co-hosts", async () => {
    const { container } = await mount(moved);
    expect(container.textContent).toContain(WHOLE_EVENT_LINE);
    expect([...container.querySelectorAll("h2")].map((h) => h.textContent)).not.toContain("Co-hosts");
  });

  it("deletes the date by cancelling it, so the series date it replaced stays gone", async () => {
    const { container } = await mount(moved);
    await act(async () => container.querySelector<HTMLElement>("#confirm-delete")!.click());
    expect(remove).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledWith({ is_cancelled: true });
  });

  it("still deletes a one-off event", async () => {
    const { container } = await mount();
    await act(async () => container.querySelector<HTMLElement>("#confirm-delete")!.click());
    expect(remove).toHaveBeenCalledOnce();
    expect(update).not.toHaveBeenCalled();
  });
});

// Weekly from Wednesday 3 March 2027, 7 to 8 pm, opened from 17 March, after the spring change.
const series = {
  ...event,
  start_time: "2027-03-04T01:00:00.000Z",
  end_time: "2027-03-04T02:00:00.000Z",
  recurrence_frequency: "weekly",
  recurrence_interval: 1,
  recurrence_end_mode: "never",
} as unknown as Event;

function type(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("EditEventForm on every date of a repeating event", () => {
  it("keeps the series' first date when the time is changed from a later date", async () => {
    search = new URLSearchParams({ occurrence: "2027-03-18T00:00:00.000Z" });
    const { container, submit } = await mount(series);
    await act(async () => type(container.querySelector<HTMLInputElement>("#start_time")!, "2027-03-17T18:00"));
    await submit();
    expect(update.mock.calls[0][0]).toMatchObject({
      start_time: "2027-03-04T00:00:00.000Z",
      end_time: "2027-03-04T01:00:00.000Z",
    });
    // Back to the date at its new time.
    expect(replace).toHaveBeenLastCalledWith("/g/g1/calendar/e1?occurrence=2027-03-17T23%3A00%3A00.000Z");
  });

  it("goes back to the day a date moved to with the series, and to the event when that is not one of its dates", async () => {
    search = new URLSearchParams({ occurrence: "2027-03-18T00:00:00.000Z" });
    const { container, submit } = await mount(series);
    await act(async () => type(container.querySelector<HTMLInputElement>("#start_time")!, "2027-03-18T19:00"));
    await submit();
    expect(replace).toHaveBeenLastCalledWith("/g/g1/calendar/e1?occurrence=2027-03-19T00%3A00%3A00.000Z");
    act(() => mounted!.root.unmount());
    mounted!.container.remove();
    const ending = await mount({ ...series, recurrence_end_mode: "until", recurrence_until: "2027-03-18T12:00:00.000Z" } as Event);
    await act(async () => type(ending.container.querySelector<HTMLInputElement>("#start_time")!, "2027-03-18T19:00"));
    await ending.submit();
    expect(replace).toHaveBeenLastCalledWith("/g/g1/calendar/e1");
  });

  it("shows Co-hosts for every date, and the whole-event line in its place for this date only", async () => {
    search = new URLSearchParams({ occurrence: "2027-03-18T00:00:00.000Z" });
    const { container } = await mount(series);
    expect(container.textContent).toContain("Co-hosts");
    expect(container.textContent).not.toContain(WHOLE_EVENT_LINE);
    await act(async () => section!.onChange((held) => [...held, { id: "u3" }]));

    await pickScope(container, "This date only");
    expect([...container.querySelectorAll("h2")].map((h) => h.textContent)).not.toContain("Co-hosts");
    expect(container.textContent).toContain(WHOLE_EVENT_LINE);

    // A co-host added before the switch is still listed after it.
    await pickScope(container, "Every date");
    expect(section!.coHosts).toEqual([{ id: "u3" }]);
  });

  it("leaves how the event repeats alone when the time is changed on an event set to every 2 weeks", async () => {
    search = new URLSearchParams({ occurrence: "2027-03-18T00:00:00.000Z" });
    const { container, submit } = await mount({ ...series, recurrence_interval: 2 } as Event);
    await act(async () => type(container.querySelector<HTMLInputElement>("#start_time")!, "2027-03-17T18:00"));
    await submit();
    const row = update.mock.calls[0][0] as Record<string, unknown>;
    expect(row).toMatchObject({ start_time: "2027-03-04T00:00:00.000Z" });
    expect(row).not.toHaveProperty("recurrence_interval");
    expect(row).not.toHaveProperty("recurrence_frequency");
  });

  it("writes no time when only the title is changed", async () => {
    search = new URLSearchParams({ occurrence: "2027-03-18T00:00:00.000Z" });
    const { submit } = await mount(series);
    await submit();
    const row = update.mock.calls[0][0] as Record<string, unknown>;
    expect(row).not.toHaveProperty("start_time");
    expect(row).not.toHaveProperty("end_time");
  });
});

describe("EditEventForm asking whether to tell people", () => {
  const dialog = () => document.querySelector('[role="dialog"]')!;
  const press = (label: string) =>
    act(async () => [...dialog().querySelectorAll("button")].find((b) => b.textContent === label)!.click());
  const set = (container: HTMLElement, id: string, value: string) =>
    act(async () => type(container.querySelector<HTMLInputElement>(`#${id}`)!, value));
  const MEAL: EventQuestion = { id: "q1", kind: "choice", prompt: "Meal", is_required: false, choices: [{ id: "a", label: "A" }, { id: "b", label: "B" }] };

  beforeEach(() => {
    checkTell.mockResolvedValue("ask");
    search = new URLSearchParams({ occurrence: "2027-03-18T00:00:00.000Z" });
  });

  it("asks before it saves anything, the questions included, and closing keeps the form", async () => {
    const { container, submit } = await mount({ ...series, is_rsvp_enabled: true } as Event, true, { asked: [MEAL], answeredIds: [] });
    await set(container, "q1", "Dinner");
    await set(container, "start_time", "2027-03-17T18:00");
    await submit();
    expect(dialog().textContent).toContain("Tell people about this change?");
    expect(checkTell.mock.calls[0][1]).toMatchObject({ action: "change", eventId: "e1", date: null, change: { start_time: "2027-03-04T00:00:00.000Z" } });
    await press("Keep editing");
    expect(order).toEqual([]);
    expect(update).not.toHaveBeenCalled();
    expect(actAndTell).not.toHaveBeenCalled();
    expect(container.querySelector<HTMLInputElement>("#start_time")!.value).toBe("2027-03-17T18:00");
  });

  it("saves and tells people with the note, and goes on as any save does", async () => {
    const { container, submit } = await mount(series);
    await set(container, "start_time", "2027-03-17T18:00");
    await submit();
    const note = dialog().querySelector("textarea")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(note, " Bring a coat ");
      note.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await press("Save changes");
    expect(actAndTell).toHaveBeenCalledExactlyOnceWith(
      { action: "change", eventId: "e1", date: null, change: expect.objectContaining({ title: "Supper", start_time: "2027-03-04T00:00:00.000Z" }) },
      { note: "Bring a coat", requestId: expect.any(String) },
    );
    expect(update).not.toHaveBeenCalled();
    expect(replace).toHaveBeenLastCalledWith("/g/g1/calendar/e1?occurrence=2027-03-17T23%3A00%3A00.000Z");
    expect(warned).not.toHaveBeenCalled();
  });

  it("names the day of the one date it saves", async () => {
    const { container, submit } = await mount(series);
    await pickScope(container, "This date only");
    await set(container, "end_time", "2027-03-17T21:00");
    await submit();
    actAndTell.mockResolvedValue({ ok: true, missed: true });
    await press("Save changes");
    expect(actAndTell.mock.calls[0][0]).toMatchObject({ eventId: "e1", date: "2027-03-17", change: { end_time: "2027-03-18T02:00:00.000Z" } });
    expect(insert).not.toHaveBeenCalled();
    expect(warned).toHaveBeenCalledWith("Saved, but some people weren't told.");
  });

  it("leaves out a location nobody changed, so another host's stays", async () => {
    const { container, submit } = await mount({ ...event, location: "Hall " } as Event);
    await set(container, "title", "Supper outside");
    await submit();
    expect(checkTell).not.toHaveBeenCalled();
    expect(update.mock.calls[0][0]).not.toHaveProperty("location");
    await set(container, "location", "");
    await submit();
    expect(checkTell.mock.calls[0][1].change).toMatchObject({ location: null });
  });

  it("asks again and sends the times and place a save that may have landed sent, though the form is back as it was", async () => {
    const { container, submit } = await mount({ ...series, location: "Hall" } as Event);
    await pickScope(container, "This date only");
    await set(container, "location", "Park");
    const loadedStart = container.querySelector<HTMLInputElement>("#start_time")!.value;
    await set(container, "start_time", "2027-03-17T18:00");
    await submit();
    actAndTell.mockResolvedValue({ ok: false });
    await press("Save changes");
    await press("Keep editing");
    await set(container, "location", "Hall");
    await set(container, "start_time", loadedStart);
    checkTell.mockResolvedValue("nobody");
    await submit();
    expect(checkTell).toHaveBeenCalledTimes(2);
    expect(insert).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ id: "e1", date: "2027-03-17", location: "Hall", start_time: "2027-03-18T00:00:00.000Z", end_time: "2027-03-18T01:00:00.000Z" }),
    );
  });

  it("saves as before with the choice off", async () => {
    const { container, submit } = await mount(series);
    await set(container, "start_time", "2027-03-17T18:00");
    await submit();
    await act(async () => dialog().querySelector<HTMLElement>('[role="switch"]')!.click());
    await press("Save changes");
    expect(actAndTell).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledOnce();
  });

  it("asks nothing when the start, the end and the location stay, or nobody could be told", async () => {
    const plain = await mount({ ...series, end_time: null });
    await set(plain.container, "title", "Supper outside");
    await plain.submit();
    expect(checkTell).not.toHaveBeenCalled();
    expect(update.mock.calls[0][0]).not.toHaveProperty("end_time");
    checkTell.mockResolvedValue("nobody");
    await set(plain.container, "start_time", "2027-03-17T18:00");
    await plain.submit();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(update).toHaveBeenCalledTimes(2);
    expect(actAndTell).not.toHaveBeenCalled();
  });

  it("holds a note that is too long, and keeps the question open when the save fails", async () => {
    const { container, submit } = await mount(series);
    await set(container, "start_time", "2027-03-17T18:00");
    await submit();
    const note = dialog().querySelector("textarea")!;
    const write = (value: string) =>
      act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(note, value);
        note.dispatchEvent(new Event("input", { bubbles: true }));
      });
    await write("a".repeat(501));
    expect(dialog().textContent).toContain("Keep the note to 500 characters or fewer.");
    await press("Save changes");
    expect(actAndTell).not.toHaveBeenCalled();
    await write("a".repeat(500));
    actAndTell.mockResolvedValue({ ok: false });
    await press("Save changes");
    expect(said).toHaveBeenCalledOnce();
    expect(dialog().textContent).toContain("Tell people about this change?");
    actAndTell.mockResolvedValue({ ok: false, code: "EC003" });
    await press("Save changes");
    expect(said).toHaveBeenLastCalledWith("This event has started, so it can't be changed.");
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });
});

describe("EditEventForm on this date only", () => {
  const date = "2027-03-18T00:00:00.000Z";
  async function open(shown: Event = series) {
    search = new URLSearchParams({ occurrence: date });
    const form = await mount(shown);
    await pickScope(form.container, "This date only");
    const set = (id: "start_time" | "end_time" | "title", value: string) =>
      act(async () => type(form.container.querySelector<HTMLInputElement>(`#${id}`)!, value));
    return { ...form, set };
  }
  const saved = () => {
    expect(insert).toHaveBeenCalledOnce();
    expect(update).not.toHaveBeenCalled();
    return insert.mock.calls[0][0];
  };

  it("saves the new start and end in one save, with the date's original time on record", async () => {
    const { set, submit } = await open();
    await set("start_time", "2027-03-17T18:00");
    await set("end_time", "2027-03-17T19:30");
    await submit();
    expect(saved()).toMatchObject({
      start_time: "2027-03-17T23:00:00.000Z",
      end_time: "2027-03-18T00:30:00.000Z",
      id: "e1",
      date: "2027-03-17",
    });
  });

  it("moves the date to another day", async () => {
    const { set, submit } = await open();
    await set("start_time", "2027-03-18T18:00");
    await submit();
    expect(saved()).toMatchObject({
      start_time: "2027-03-18T23:00:00.000Z",
      end_time: "2027-03-19T00:00:00.000Z",
      date: "2027-03-17",
    });
  });

  it("leaves the times and the location out when only the title changes", async () => {
    const { set, submit } = await open({ ...series, location: "Hall" } as Event);
    await set("title", "Supper outside");
    await submit();
    expect(saved()).toEqual({ id: "e1", date: "2027-03-17", title: "Supper outside", description: null, is_rsvp_enabled: false });
  });

  it("keeps a date without an end time that way", async () => {
    const { submit } = await open({ ...series, end_time: null });
    await submit();
    expect(saved()).not.toHaveProperty("end_time");
  });

  it("never saves the end it suggested for a date with no later end of its own", async () => {
    const { container, set, submit } = await open({ ...series, end_time: series.start_time });
    expect(container.querySelector<HTMLInputElement>("#end_time")!.value).toBe("2027-03-17T20:00");
    await set("title", "Supper outside");
    await submit();
    expect(saved()).not.toHaveProperty("end_time");
  });

  it("saves no end time once it is emptied", async () => {
    const { set, submit } = await open();
    await set("end_time", "");
    await submit();
    expect(saved()).toMatchObject({ start_time: date, end_time: null });
  });

  it("refuses an end before the start and saves nothing", async () => {
    const { container, set, submit } = await open();
    await set("end_time", "2027-03-17T18:00");
    await submit();
    expect(container.textContent).toContain("Enter an end time after the start time.");
    expect(insert).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });
});

describe("EditEventForm Let the group see who's coming", () => {
  const field = (container: HTMLElement) => container.querySelector<HTMLElement>('[aria-describedby="show_attendee_list-help"]');
  const lines = (container: HTMLElement) => container.textContent!.split(WHOLE_EVENT_LINE).length - 1;
  const asking = { ...event, is_rsvp_enabled: true } as Event;

  it("shows only while the event asks for RSVPs", async () => {
    const { container } = await mount();
    expect(field(container)).toBeNull();
    await act(async () => container.querySelector<HTMLElement>("#is_rsvp_enabled")!.click());
    expect(container.textContent).toContain(SHOW_ATTENDEES_LABEL);
  });

  it("starts from the event's choice and saves the new one", async () => {
    const { container, submit } = await mount(asking);
    expect(field(container)!.getAttribute("aria-checked")).toBe("false");
    await act(async () => field(container)!.click());
    await submit();
    expect(update.mock.calls[0][0]).toMatchObject({ show_attendee_list: true });
  });

  it("gives way to one whole-event line on a moved date, which saves none", async () => {
    const { container, submit } = await mount({ ...moved, is_rsvp_enabled: true });
    expect(field(container)).toBeNull();
    expect(lines(container)).toBe(1);
    await submit();
    expect(update.mock.calls[0][0]).not.toHaveProperty("show_attendee_list");
  });

  it("gives way to the same line for This date only, which saves none", async () => {
    search = new URLSearchParams({ occurrence: "2026-11-12T18:00:00.000Z" });
    const { container, submit } = await mount({
      ...asking,
      recurrence_frequency: "weekly",
      recurrence_interval: 1,
      recurrence_end_mode: "never",
    });
    expect(field(container)).not.toBeNull();
    await pickScope(container, "This date only");
    expect(field(container)).toBeNull();
    expect(lines(container)).toBe(1);
    await submit();
    expect(insert).toHaveBeenCalledOnce();
    expect(insert.mock.calls[0][0]).not.toHaveProperty("show_attendee_list");
  });
});

describe("EditEventForm head counts", () => {
  const asking = {
    ...event,
    is_rsvp_enabled: true,
    ask_head_counts: true,
    allow_others: true,
    others_limit: 2,
    ask_childcare: false,
    start_time: "2027-03-04T01:00:00.000Z",
    recurrence_frequency: "weekly",
    recurrence_interval: 1,
    recurrence_end_mode: "never",
  } as unknown as Event;
  const IDS = ["ask_head_counts", "allow_others", "ask_childcare"];
  const shown = (container: HTMLElement) => IDS.filter((id) => container.querySelector(`#${id}`));
  const lines = (container: HTMLElement) => container.textContent!.split(WHOLE_EVENT_LINE).length - 1;
  const press = (container: HTMLElement, label: string) =>
    act(async () => container.querySelector<HTMLElement>(`button[aria-label="${label}"]`)!.click());

  it("saves the four settings for every date, with no whole-event line", async () => {
    const { container, submit } = await mount(asking);
    expect(shown(container)).toEqual(IDS);
    expect(lines(container)).toBe(0);
    await act(async () => container.querySelector<HTMLElement>("#ask_childcare")!.click());
    await press(container, "Increase Others per answer");
    await submit();
    expect(update.mock.calls[0][0]).toMatchObject({
      ask_head_counts: true,
      allow_others: true,
      others_limit: 3,
      ask_childcare: true,
    });
  });

  it("keeps the limit when others are turned off", async () => {
    const { container, submit } = await mount(asking);
    await act(async () => container.querySelector<HTMLElement>("#allow_others")!.click());
    expect(container.textContent).not.toContain("Others per answer");
    await submit();
    expect(update.mock.calls[0][0]).toMatchObject({ allow_others: false, others_limit: 2 });
  });

  it("shows only head counts until it is on, and nothing while RSVPs are off", async () => {
    const { container } = await mount({ ...asking, ask_head_counts: false } as Event);
    expect(shown(container)).toEqual(["ask_head_counts"]);
    await act(async () => container.querySelector<HTMLElement>("#is_rsvp_enabled")!.click());
    expect(shown(container)).toEqual([]);
  });

  it("shows the whole-event line once in their place for this date only, and saves none", async () => {
    search = new URLSearchParams({ occurrence: "2027-03-18T00:00:00.000Z" });
    const { container, submit } = await mount(asking);
    expect(lines(container)).toBe(0);
    const scope = [...container.querySelectorAll("button")].find((b) => b.textContent === "This date only")!;
    await act(async () => scope.click());
    expect(shown(container)).toEqual([]);
    expect(lines(container)).toBe(1);
    await submit();
    expect(insert).toHaveBeenCalledOnce();
    for (const column of [...IDS, "others_limit"]) expect(insert.mock.calls[0][0]).not.toHaveProperty(column);
  });

  it("shows the line once on a moved date, and saves none", async () => {
    const { container, submit } = await mount({ ...moved, is_rsvp_enabled: true } as Event);
    expect(shown(container)).toEqual([]);
    expect(lines(container)).toBe(1);
    await submit();
    for (const column of [...IDS, "others_limit"]) expect(update.mock.calls[0][0]).not.toHaveProperty(column);
  });
});

describe("EditEventForm co-hosts", () => {
  it("lists a newer read over its own changes, and keeps them when a read fails", async () => {
    const { render } = await mount();
    await act(async () => section!.onChange((held) => [...held, { id: "u3" }]));
    await render(null);
    expect(section!.coHosts).toEqual([{ id: "u3" }]);
    await render([{ id: "u3", person: null }, { id: "u4", person: null }]);
    expect(section!.coHosts!.map((h) => h.id)).toEqual(["u3", "u4"]);
  });
});

describe("EditEventForm for a co-host", () => {
  it("has no Delete event, and co-hosts they can only read", async () => {
    const { container } = await mount(event, false);
    expect([...container.querySelectorAll("button")].map((b) => b.textContent)).not.toContain("Delete event");
    expect(container.querySelector("#confirm-delete")).toBeNull();
    expect(section!.canChange).toBe(false);
  });

  it("offers both to someone who can delete the event", async () => {
    const { container } = await mount();
    expect([...container.querySelectorAll("button")].map((b) => b.textContent)).toContain("Delete event");
    expect(section!.canChange).toBe(true);
  });
});

describe("EditEventForm questions", () => {
  const MEAL: EventQuestion = {
    id: "q1",
    kind: "choice",
    prompt: "Meal",
    is_required: false,
    choices: [{ id: "chi", label: "Chicken" }, { id: "veg", label: "Vegetarian" }],
  };
  const asking = { ...event, is_rsvp_enabled: true, ask_food_needs: false } as Event;
  const button = (label: string) =>
    [...document.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === label);
  const press = (label: string) => act(async () => button(label)!.click());
  const type = async (id: string, value: string) => {
    const el = document.getElementById(id)!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value);
    await act(async () => el.dispatchEvent(new Event("input", { bubbles: true })));
  };
  const required = () => document.querySelector<HTMLElement>('[role="checkbox"]')!;

  it("saves the questions before the event, and leaves them alone when nothing changed", async () => {
    const { container, submit } = await mount(asking, true, { asked: [MEAL], answeredIds: [] });
    await act(async () => container.querySelector<HTMLElement>("#ask_food_needs")!.click());
    await submit();
    expect(order).toEqual(["update"]);
    expect(update.mock.calls[0][0]).toMatchObject({ ask_food_needs: true });
    await type("q1", "Dinner");
    await submit();
    expect(order).toEqual(["update", "event_questions_save", "update"]);
    expect(rpc.mock.calls[0][1]).toMatchObject({ _event_id: "e1", _questions: [{ id: "q1", prompt: "Dinner" }], _read: [{ id: "q1" }] });
  });

  it("saves nothing of the event when the questions are refused, and takes the newer ones", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    rpc.mockReturnValue({ error: { code: "EQ002", message: "answered" } });
    const { submit, render } = await mount(asking, true, { asked: [MEAL], answeredIds: [] });
    await press("Delete question");
    expect(document.getElementById("q1")).toBeNull();
    await submit();
    expect(rpc.mock.calls[0][1]).toMatchObject({ _questions: [], _read: [{ id: "q1" }] });
    expect(update).not.toHaveBeenCalled();
    expect(refresh).toHaveBeenCalledOnce();
    await render([], { asked: [MEAL], answeredIds: ["q1"] });
    expect(document.body.textContent).toContain("People have answered.");
  });

  it("sends an undone question again after the questions saved and the event did not", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { submit } = await mount(asking, true, { asked: [], answeredIds: [] });
    await press("Add question");
    const id = document.querySelector<HTMLInputElement>('input[maxlength="100"]')!.id;
    await type(id, "Meal");
    landed = [];
    await submit();
    landed = [{ id: "e1" }];
    expect(rpc).toHaveBeenCalledOnce();
    await press("Delete question");
    await submit();
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc.mock.lastCall![1]).toMatchObject({ _questions: [], _read: [{ id }] });
    await submit();
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it("sends the questions again after a save that failed, even put back as they were", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    rpc.mockReturnValueOnce({ error: { code: "", message: "Failed to fetch" } });
    const { submit } = await mount(asking, true, { asked: [MEAL], answeredIds: [] });
    await type("q1", "Dinner");
    await submit();
    expect(update).not.toHaveBeenCalled();
    await type("q1", "Meal");
    await submit();
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc.mock.lastCall![1]).toMatchObject({ _questions: [{ id: "q1", prompt: "Meal" }], _read: [{ id: "q1", prompt: "Meal", choices: [{ id: "chi" }, { id: "veg" }] }] });
    expect(update).toHaveBeenCalledOnce();
  });

  it("takes the newer questions when another host added or deleted one", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (const code of ["EQ003", "23505"]) {
      rpc.mockReturnValueOnce({ error: { code, message: "changed" } });
      const { submit, render } = await mount(asking, true, { asked: [MEAL], answeredIds: [] });
      await type("q1", "Dinner");
      await submit();
      await render([], { asked: [{ ...MEAL, id: "q2", prompt: "Song" }], answeredIds: [] });
      expect(document.getElementById("q1")).toBeNull();
      await type("q2", "Hymn");
      await submit();
      expect(rpc.mock.lastCall![1]).toMatchObject({ _questions: [{ id: "q2" }], _read: [{ id: "q2" }] });
      act(() => mounted!.root.unmount());
      mounted!.container.remove();
      mounted = null;
    }
  });

  it("keeps edited questions through a read that fails, and saves them", async () => {
    const { submit, render } = await mount(asking, true, { asked: [MEAL], answeredIds: [] });
    await type("q1", "Dinner");
    await render([], null);
    await render([], { asked: [MEAL], answeredIds: [] });
    expect(document.querySelector<HTMLInputElement>("#q1")!.value).toBe("Dinner");
    await render([], null);
    await submit();
    expect(rpc.mock.calls[0][1]).toMatchObject({ _questions: [{ id: "q1", prompt: "Dinner" }], _read: [{ id: "q1", prompt: "Meal" }] });
  });

  it("never deletes a question another host added while the form was open", async () => {
    const { submit, render } = await mount(asking, true, { asked: [MEAL], answeredIds: [] });
    await render([], { asked: [MEAL, { ...MEAL, id: "q2", prompt: "Song" }], answeredIds: [] });
    await type("q1", "Dinner");
    await submit();
    expect(rpc.mock.calls[0][1]).toMatchObject({ _questions: [{ id: "q1" }], _read: [{ id: "q1" }] });
  });

  it("locks an answered question to typos, new choices and making it optional", async () => {
    await mount(asking, true, { asked: [MEAL], answeredIds: ["q1"] });
    expect(document.body.textContent).toContain("People have answered. You can fix typos, but not delete choices or make it required.");
    expect(button("Short answer")).toBeUndefined();
    expect(button("Delete choice 1")).toBeUndefined();
    expect(required().hasAttribute("data-disabled")).toBe(true);
    await press("Add choice");
    expect(button("Delete choice 3")).toBeDefined();
    expect(button("Delete choice 2")).toBeUndefined();
  });

  it("lets an answered required question become optional", async () => {
    await mount(asking, true, { asked: [{ ...MEAL, is_required: true }], answeredIds: ["q1"] });
    expect(required().hasAttribute("data-disabled")).toBe(false);
    await act(async () => required().click());
    expect(required().getAttribute("aria-checked")).toBe("false");
  });

  it("asks before it deletes an answered question, then deletes it at once", async () => {
    await mount(asking, true, { asked: [MEAL], answeredIds: ["q1"] });
    await press("Delete question");
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Delete this question and its answers?");
    expect(remove).not.toHaveBeenCalled();
    await act(async () => [...document.querySelectorAll<HTMLElement>('[role="dialog"] button')].find((b) => b.textContent === "Delete question")!.click());
    expect(remove).toHaveBeenCalledOnce();
    expect(document.getElementById("q1")).toBeNull();
    expect(update).not.toHaveBeenCalled();
  });

  it("shows the whole-event line in place of both settings for one date and a moved date", async () => {
    search = new URLSearchParams("occurrence=2026-11-12T18:00:00.000Z");
    const { container } = await mount({ ...asking, recurrence_frequency: "weekly" } as Event);
    expect(container.textContent).toContain("Up to 3 questions.");
    await pickScope(container, "This date only");
    expect(container.textContent).not.toContain("Up to 3 questions.");
    expect(container.querySelector("#ask_food_needs")).toBeNull();
    expect(container.textContent).toContain(WHOLE_EVENT_LINE);
    act(() => mounted!.root.unmount());
    mounted!.container.remove();
    const again = await mount({ ...moved, is_rsvp_enabled: true } as Event, true, null);
    expect(again.container.querySelector("#ask_food_needs")).toBeNull();
    expect(again.container.textContent).toContain(WHOLE_EVENT_LINE);
    await again.submit();
    expect(rpc).not.toHaveBeenCalled();
    expect(update.mock.calls[0][0]).not.toHaveProperty("ask_food_needs");
  });

  it("offers no change to questions it could not read, and saves none", async () => {
    const { container, submit } = await mount(asking, true, null);
    expect(container.querySelector("#ask_food_needs")).toBeNull();
    await submit();
    expect(order).toEqual(["update"]);
  });
});

describe("EditEventForm spots and reply-by date", () => {
  const asking = {
    ...event,
    is_rsvp_enabled: true,
    start_time: "2027-03-04T01:00:00.000Z",
    spot_limit: 8,
    reply_by: "2027-03-02T01:00:00+00:00",
  } as Event;
  const repeating = { ...asking, recurrence_frequency: "weekly", recurrence_interval: 1, recurrence_end_mode: "never", reply_by: null } as Event;
  const field = (container: HTMLElement, id: string) => container.querySelector<HTMLInputElement>(`#${id}`);
  const type = async (container: HTMLElement, id: string, value: string) => {
    const el = field(container, id)!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value);
    await act(async () => el.dispatchEvent(new Event("input", { bubbles: true })));
  };

  it("keeps what is stored, and clears a limit left empty", async () => {
    const { container, submit } = await mount(asking);
    expect(field(container, "spot_limit")!.value).toBe("8");
    await submit();
    expect(update.mock.calls[0][0]).toMatchObject({ spot_limit: 8, reply_by: asking.reply_by });
    await type(container, "spot_limit", "");
    await submit();
    expect(update.mock.calls[1][0]).toMatchObject({ spot_limit: null });
  });

  it("tells the reminder about a reply-by date only while the event takes one", async () => {
    const told = (container: HTMLElement) => field(container, "reminder")!.dataset.hasReplyBy;
    const { container } = await mount(asking);
    expect(told(container)).toBe("true");
    await act(async () => container.querySelector<HTMLElement>("#is_rsvp_enabled")!.click());
    expect(told(container)).toBe("false");
    for (const shown of [{ ...asking, reply_by: null }, { ...repeating, reply_by: asking.reply_by }] as Event[]) {
      act(() => mounted!.root.unmount());
      mounted!.container.remove();
      expect(told((await mount(shown)).container)).toBe("false");
    }
  });

  it("refuses a start moved before the reply-by time", async () => {
    const { container, submit } = await mount(asking);
    await type(container, "start_time", "2027-02-20T18:00");
    await submit();
    expect(update).not.toHaveBeenCalled();
    expect(container.textContent).toContain("Pick a reply-by time before the event starts.");
    expect(document.activeElement).toBe(field(container, "reply_by"));
  });

  it("offers a repeating event the limit alone, and one date of it neither", async () => {
    const { container, submit } = await mount(repeating);
    expect([!!field(container, "spot_limit"), !!field(container, "reply_by")]).toEqual([true, false]);
    await submit();
    expect(update.mock.calls[0][0]).toMatchObject({ spot_limit: 8, reply_by: null });
    act(() => mounted!.root.unmount());
    mounted!.container.remove();
    const moved = { ...repeating, id: "m1", series_id: "e1", recurrence_frequency: null, spot_limit: null } as Event;
    const date = await mount(moved);
    expect(field(date.container, "spot_limit")).toBeNull();
    expect(date.container.textContent!.split(WHOLE_EVENT_LINE)).toHaveLength(2);
    await date.submit();
    expect(update.mock.calls[1][0]).not.toHaveProperty("spot_limit");
    expect(update.mock.calls[1][0]).not.toHaveProperty("reply_by");
  });

  it("keeps both when RSVPs are turned off", async () => {
    const { container, submit } = await mount(asking);
    await act(async () => container.querySelector<HTMLElement>("#is_rsvp_enabled")!.click());
    expect(field(container, "spot_limit")).toBeNull();
    await submit();
    expect(update.mock.calls[0][0]).toMatchObject({ is_rsvp_enabled: false, spot_limit: 8, reply_by: asking.reply_by });
  });
});

describe("EditEventForm on an event that is or can be cancelled", () => {
  const labels = (container: HTMLElement) => [...container.querySelectorAll("button")].map((b) => b.textContent);

  it("offers a co-host both cancels on a date and no Delete event", async () => {
    targets = ["date", "series"];
    const { container } = await mount(event, false);
    expect(labels(container)).toEqual(expect.arrayContaining(["Cancel this date", "Cancel event"]));
    expect(labels(container)).not.toContain("Delete event");
  });

  it("opens the event's page once it is cancelled", async () => {
    targets = ["event"];
    const { container } = await mount(event, false);
    const press = (within: ParentNode) =>
      act(async () => [...within.querySelectorAll("button")].find((b) => b.textContent === "Cancel event")!.click());
    await press(container);
    expect(push).not.toHaveBeenCalled();
    await press(document.querySelector('[role="alertdialog"], [role="dialog"]')!);
    expect(rpc).toHaveBeenCalledWith("event_cancel", { _event_id: "e1" });
    expect(push).toHaveBeenCalledWith("/g/g1/calendar/e1");
  });

  it("offers no cancel once nothing of it is to come", async () => {
    const { container } = await mount();
    expect(labels(container).filter((l) => l?.startsWith("Cancel "))).toEqual([]);
  });

  it.each([
    ["EC002", "This event is cancelled. Restore it before you edit it."],
    ["EC003", "This event has started, so it can't be changed."],
  ])("says why a save from a form opened before the cancel is refused: %s", async (code, line) => {
    writeError = { code };
    const { submit } = await mount();
    await submit();
    expect(said).toHaveBeenCalledWith(line);
    expect(refresh).toHaveBeenCalled();
  });

  it("says it for one date", async () => {
    writeError = { code: "EC002" };
    search = new URLSearchParams({ occurrence: "2027-03-18T00:00:00.000Z" });
    const { container, submit } = await mount(series);
    await pickScope(container, "This date only");
    await submit();
    expect(insert).toHaveBeenCalledOnce();
    expect(said).toHaveBeenCalledWith("This event is cancelled. Restore it before you edit it.");
  });

  it("says it when the save lands on no row because the date was cancelled", async () => {
    landed = [];
    stored = { start_time: "2099-01-01T00:00:00Z", is_cancelled: true, date_cancelled_at: "2026-11-01T00:00:00Z" };
    const { submit } = await mount();
    await submit();
    expect(said).toHaveBeenCalledWith("This event is cancelled. Restore it before you edit it.");
    stored = null;
    await submit();
    expect(said).toHaveBeenLastCalledWith("Couldn't save the event. Try again.");
  });
});

describe("EditEventForm Show me as a host", () => {
  const field = (container: HTMLElement) => container.querySelector<HTMLElement>('[aria-describedby="show_maker_as_host-help"]');
  const repeating = { ...event, recurrence_frequency: "weekly", recurrence_interval: 1, recurrence_end_mode: "never" } as Event;

  it("shows the maker their choice with its help text, directly above Co-hosts, with RSVPs on or off", async () => {
    showAsHost = true;
    const { container } = await mount();
    expect(field(container)!.getAttribute("role")).toBe("switch");
    expect(field(container)!.getAttribute("aria-checked")).toBe("true");
    expect(container.textContent).toContain(SHOW_AS_HOST_LABEL);
    expect(container.textContent).toContain(SHOW_AS_HOST_HELP);
    const coHosts = [...container.querySelectorAll("h2")].find((h) => h.textContent === "Co-hosts")!;
    expect(coHosts.previousElementSibling!.contains(field(container))).toBe(true);
    await act(async () => container.querySelector<HTMLElement>("#is_rsvp_enabled")!.click());
    expect(field(container)).not.toBeNull();
  });

  it("starts off for a maker who chose not to show", async () => {
    showAsHost = false;
    const { container } = await mount();
    expect(field(container)!.getAttribute("aria-checked")).toBe("false");
  });

  it("shows no switch and no line about it to anyone else, and their save leaves the setting out", async () => {
    const { container, submit } = await mount();
    expect(field(container)).toBeNull();
    expect(container.textContent).not.toContain(SHOW_AS_HOST_LABEL);
    expect(container.textContent).not.toContain("Hosted by");
    await submit();
    expect(update.mock.calls[0][0]).not.toHaveProperty("show_maker_as_host");
  });

  it("saves the choice only when the maker changed it", async () => {
    showAsHost = true;
    const { container, submit } = await mount();
    await submit();
    expect(update.mock.calls[0][0]).not.toHaveProperty("show_maker_as_host");
    await act(async () => field(container)!.click());
    await act(async () => field(container)!.click());
    await submit();
    expect(update.mock.calls[1][0]).not.toHaveProperty("show_maker_as_host");
    await act(async () => field(container)!.click());
    await submit();
    expect(update.mock.calls[2][0]).toMatchObject({ show_maker_as_host: false });
  });

  it("sends the switch as it stands on every save after one that carried it failed, since that one may have landed", async () => {
    showAsHost = true;
    const { container, submit } = await mount();
    await act(async () => field(container)!.click());
    writeError = { code: "XX000" };
    await submit();
    expect(update.mock.calls[0][0]).toMatchObject({ show_maker_as_host: false });
    writeError = null;
    await act(async () => field(container)!.click());
    await submit();
    expect(update.mock.calls[1][0]).toMatchObject({ show_maker_as_host: true });
  });

  it("turns it on again for a maker who had it off", async () => {
    showAsHost = false;
    const { container, submit } = await mount();
    await act(async () => field(container)!.click());
    await submit();
    expect(update.mock.calls[0][0]).toMatchObject({ show_maker_as_host: true });
  });

  it("saves it with a change people are told about", async () => {
    showAsHost = true;
    checkTell.mockResolvedValue("ask");
    const { container, submit } = await mount();
    await act(async () => field(container)!.click());
    await act(async () => type(container.querySelector<HTMLInputElement>("#start_time")!, "2026-11-06T12:00"));
    await submit();
    expect(checkTell.mock.calls[0][1].change).toMatchObject({ show_maker_as_host: false });
  });

  it("shows for Every date, and gives way to the whole-event line for This date only, which saves none", async () => {
    showAsHost = true;
    search = new URLSearchParams({ occurrence: "2026-11-12T18:00:00.000Z" });
    const { container, submit } = await mount(repeating);
    expect(field(container)).not.toBeNull();
    expect(container.textContent).not.toContain(WHOLE_EVENT_LINE);
    await act(async () => field(container)!.click());
    await pickScope(container, "This date only");
    expect(field(container)).toBeNull();
    expect(container.textContent).toContain(WHOLE_EVENT_LINE);
    await submit();
    expect(update).not.toHaveBeenCalled();
    expect(insert).toHaveBeenCalledOnce();
    expect(insert.mock.calls[0][0]).not.toHaveProperty("show_maker_as_host");
  });

  it("gives way to the whole-event line on a moved date, which saves none", async () => {
    const { container, submit } = await mount(moved);
    expect(field(container)).toBeNull();
    expect(container.textContent).toContain(WHOLE_EVENT_LINE);
    await submit();
    expect(update.mock.calls[0][0]).not.toHaveProperty("show_maker_as_host");
  });
});

describe("EditEventForm getting there", () => {
  const LINE = "These are saved for every date.";
  const weekly = { ...event, recurrence_frequency: "weekly", recurrence_interval: 1 } as unknown as Event;
  const write = async (container: HTMLElement, id: string, value: string) => {
    const el = container.querySelector<HTMLTextAreaElement>(`#${id}`)!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(el, value);
    await act(async () => el.dispatchEvent(new Event("input", { bubbles: true })));
  };
  const pick = (container: HTMLElement, label: string) =>
    act(async () => [...container.querySelectorAll("button")].find((b) => b.textContent === label)!.click());
  const pressed = (container: HTMLElement) =>
    [...container.querySelectorAll("button")].filter((b) => b.getAttribute("aria-pressed") === "true").map((b) => b.textContent);
  const afterLocation = (container: HTMLElement) => {
    const ids = [...container.querySelectorAll("input[id], textarea[id], label[for='contact_profile_id']")].map(
      (el) => el.id || el.getAttribute("for"),
    );
    return ids.slice(ids.indexOf("location") + 1, ids.indexOf("location") + 5);
  };

  it("shows the four fields directly after Location, with what the event holds, with RSVPs off and on", async () => {
    there = { parking: "Lot B", entrance: null, accessibility: "Ramp", contact_profile_id: "u1" };
    const { container } = await mount();
    expect(afterLocation(container)).toEqual(["parking", "entrance", "accessibility", "contact_profile_id"]);
    expect(container.querySelector<HTMLTextAreaElement>("#parking")!.value).toBe("Lot B");
    expect(container.querySelector<HTMLTextAreaElement>("#entrance")!.value).toBe("");
    expect(pressed(container)).toContain("Ruth Bell");
    expect(container.textContent).not.toContain(LINE);
    await act(async () => container.querySelector<HTMLElement>("#is_rsvp_enabled")!.click());
    expect(afterLocation(container)).toEqual(["parking", "entrance", "accessibility", "contact_profile_id"]);
  });

  it("writes nothing of them when none changed", async () => {
    there = { parking: "Lot B", entrance: null, accessibility: null, contact_profile_id: "u1" };
    const { submit } = await mount();
    await submit();
    expect(update).toHaveBeenCalledOnce();
    expect(Object.keys(update.mock.calls[0][0])).not.toEqual(expect.arrayContaining(["parking", "contact_profile_id"]));
  });

  it("saves only what changed to the event's own row, before the event, and never asks whom to tell about it", async () => {
    there = { parking: "Lot B", entrance: "Side door", accessibility: null, contact_profile_id: null };
    const { container, submit } = await mount();
    await write(container, "parking", "Lot C ");
    await write(container, "entrance", " ");
    await pick(container, "Zoe Young");
    await submit();
    expect(update.mock.calls.map(([row]) => row)).toEqual([
      { parking: "Lot C", entrance: null, contact_profile_id: "u2" },
      expect.not.objectContaining({ parking: expect.anything() }),
    ]);
    expect(filters.slice(0, 2)).toEqual([["id", "e1"], ["group_id", "g1"]]);
    expect(checkTell).not.toHaveBeenCalled();
    expect(replace).toHaveBeenCalledOnce();
  });

  it("clears the contact when No contact is chosen, and keeps it when RSVPs are turned on or off", async () => {
    there = { ...NO_THERE, contact_profile_id: "u1" };
    const { container, submit } = await mount();
    await act(async () => container.querySelector<HTMLElement>("#is_rsvp_enabled")!.click());
    await submit();
    expect(update).toHaveBeenCalledOnce();
    expect(update.mock.calls[0][0]).toMatchObject({ is_rsvp_enabled: true });
    expect(update.mock.calls[0][0]).not.toHaveProperty("contact_profile_id");
    update.mockReset();
    await pick(container, "No contact");
    await submit();
    expect(update.mock.calls[0][0]).toEqual({ contact_profile_id: null });
  });

  it("stops the save when the four can't be saved", async () => {
    const { container, submit } = await mount();
    await write(container, "parking", "Lot B");
    landed = [];
    await submit();
    expect(update).toHaveBeenCalledOnce();
    expect(update.mock.calls[0][0]).toEqual({ parking: "Lot B" });
    expect(said).toHaveBeenCalledWith("Couldn't save the event. Try again.");
    expect(replace).not.toHaveBeenCalled();
  });

  it("reads the hosts again when the contact stopped being one", async () => {
    const { container, submit } = await mount();
    await pick(container, "Ruth Bell");
    writeError = { code: "23514" };
    await submit();
    expect(update).toHaveBeenCalledOnce();
    expect(refresh).toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
  });

  it("writes a value put back after the event's own save failed", async () => {
    there = { ...NO_THERE, parking: "Lot A" };
    const { container, submit } = await mount();
    await write(container, "parking", "Lot B");
    update.mockImplementation((row: object) => {
      landed = "parking" in row ? [{ id: "e1" }] : [];
    });
    await submit();
    expect(update.mock.calls.map(([row]) => row)).toEqual([{ parking: "Lot B" }, expect.anything()]);
    expect(replace).not.toHaveBeenCalled();
    update.mockReset();
    landed = [{ id: "e1" }];
    await write(container, "parking", "Lot A");
    await submit();
    expect(update.mock.calls[0][0]).toEqual({ parking: "Lot A" });
    expect(replace).toHaveBeenCalledOnce();
  });

  it("takes a new read's values into the fields the host left alone, and writes none of them", async () => {
    there = { ...NO_THERE, parking: "Lot A", accessibility: "Ramp at the side", contact_profile_id: "u1" };
    const { container, submit, render } = await mount();
    there = { ...NO_THERE, parking: "Lot C", accessibility: "Lift at the front" };
    await render([]);
    expect(container.querySelector<HTMLTextAreaElement>("#parking")!.value).toBe("Lot C");
    expect(container.querySelector<HTMLTextAreaElement>("#accessibility")!.value).toBe("Lift at the front");
    expect(pressed(container)).toContain("No contact");
    await submit();
    expect(update).toHaveBeenCalledOnce();
    for (const key of ["parking", "entrance", "accessibility", "contact_profile_id"]) {
      expect(update.mock.calls[0][0]).not.toHaveProperty(key);
    }
  });

  it("keeps what the host changed when a new read arrives, and writes only that", async () => {
    there = { ...NO_THERE, parking: "Lot A", entrance: "Side door", contact_profile_id: "u1" };
    const { container, submit, render } = await mount();
    await write(container, "parking", "Lot B");
    await pick(container, "Zoe Young");
    there = { ...NO_THERE, parking: "Lot C", entrance: "Front door" };
    await render([]);
    expect(container.querySelector<HTMLTextAreaElement>("#parking")!.value).toBe("Lot B");
    expect(container.querySelector<HTMLTextAreaElement>("#entrance")!.value).toBe("Front door");
    expect(pressed(container)).toContain("Zoe Young");
    await submit();
    expect(update.mock.calls[0][0]).toEqual({ parking: "Lot B", contact_profile_id: "u2" });
  });

  describe("on a repeating event", () => {
    beforeEach(() => {
      search = new URLSearchParams({ occurrence: "2026-11-12T18:00:00.000Z" });
    });

    it("says the four are saved for every date, for either choice", async () => {
      const { container } = await mount(weekly);
      expect(container.textContent).toContain(LINE);
      await pickScope(container, "This date only");
      expect(container.textContent).toContain(LINE);
      expect(afterLocation(container)).toEqual(["parking", "entrance", "accessibility", "contact_profile_id"]);
    });

    it("saves them to the whole event with This date only, and the date without them", async () => {
      const { container, submit } = await mount(weekly);
      await pickScope(container, "This date only");
      await write(container, "parking", "Lot B");
      await submit();
      expect(update.mock.calls.map(([row]) => row)).toEqual([{ parking: "Lot B" }]);
      expect(filters).toEqual([["id", "e1"], ["group_id", "g1"]]);
      expect(insert).toHaveBeenCalledOnce();
      expect(insert.mock.calls[0][0]).toMatchObject({ id: "e1", date: "2026-11-12" });
      expect(insert.mock.calls[0][0]).not.toHaveProperty("parking");
    });

    it("saves them to the whole event with Every date", async () => {
      const { container, submit } = await mount(weekly);
      await pick(container, "Ruth Bell");
      await submit();
      expect(update.mock.calls.map(([row]) => row)).toEqual([
        { contact_profile_id: "u1" },
        expect.not.objectContaining({ contact_profile_id: expect.anything() }),
      ]);
    });
  });

  it("shows a date saved on its own the whole event's four, with the line, and saves them to the whole event", async () => {
    there = { parking: "Lot B", entrance: null, accessibility: null, contact_profile_id: "u2" };
    const { container, submit } = await mount(moved);
    expect(container.textContent).toContain(LINE);
    expect(container.querySelector<HTMLTextAreaElement>("#parking")!.value).toBe("Lot B");
    expect(pressed(container)).toContain("Zoe Young");
    await write(container, "accessibility", "Ramp");
    await submit();
    expect(update.mock.calls.map(([row]) => row)).toEqual([
      { accessibility: "Ramp" },
      expect.not.objectContaining({ accessibility: expect.anything() }),
    ]);
    expect(filters.slice(0, 2)).toEqual([["id", "s1"], ["group_id", "g1"]]);
    expect(filters.slice(2, 4)).toEqual([["id", "e1"], ["group_id", "g1"]]);
  });

  it("leaves the contact alone when the hosts couldn't be read, and saves the rest", async () => {
    there = { ...NO_THERE, contact_profile_id: "u1" };
    contactChoices = null;
    const { container, submit } = await mount();
    expect(container.textContent).toContain("Couldn't load the hosts to choose from.");
    await write(container, "entrance", "Side door");
    await submit();
    expect(update.mock.calls[0][0]).toEqual({ entrance: "Side door" });
  });

  it("offers none of the four, and saves none, when they couldn't be read", async () => {
    there = null;
    const { container, submit } = await mount();
    expect(container.querySelector("#parking")).toBeNull();
    expect(container.textContent).toContain("Couldn't load getting there.");
    await submit();
    expect(update).toHaveBeenCalledOnce();
    expect(update.mock.calls[0][0]).not.toHaveProperty("parking");
  });
});

describe("EditEventForm cover photo", () => {
  const PHOTO = { ...event, cover_photo_url: "https://x/old.jpg", cover_photo_shape: "wide", cover_photo_description: "An oak" } as Event;
  const fetched = vi.fn();
  const button = (label: string) => [...mounted!.container.querySelectorAll("button")].find((b) => b.textContent === label);
  const press = (label: string) => act(async () => button(label)!.click());
  const describeIt = async (value: string) => {
    const words = mounted!.container.querySelector<HTMLTextAreaElement>("#cover_photo_description")!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(words, value);
    await act(async () => words.dispatchEvent(new Event("input", { bubbles: true })));
  };
  const coverWrites = () => update.mock.calls.map(([row]) => row).filter((row) => "cover_photo_description" in row);
  /** Lets the event's own save land and refuses the one that changes the photo. */
  const refuseCover = (error: { code: string } | null) =>
    update.mockImplementation((row: object) => {
      const isCover = "cover_photo_description" in row;
      landed = isCover ? [] : [{ id: "e1" }];
      writeError = isCover ? error : null;
    });

  beforeEach(() => {
    uploadImage.mockReset().mockResolvedValue("https://x/new.jpg");
    fetched.mockReset().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", fetched);
  });

  it("writes nothing about the photo when it wasn't touched", async () => {
    const { submit } = await mount(PHOTO);
    await submit();
    expect(update).toHaveBeenCalledOnce();
    expect(Object.keys(update.mock.calls[0][0]).filter((key) => key.startsWith("cover_photo"))).toEqual([]);
    expect(uploadImage).not.toHaveBeenCalled();
  });

  it("changes the photo after the event is saved, keeping its words, and has the old file removed", async () => {
    const { container, submit } = await mount(PHOTO);
    await pickPhoto(container);
    await submit();
    expect(update).toHaveBeenCalledTimes(2);
    expect(update.mock.calls[0][0]).toMatchObject({ title: "Supper" });
    expect(update.mock.calls[1][0]).toEqual({
      cover_photo_url: "https://x/new.jpg",
      cover_photo_shape: "card",
      cover_photo_description: "An oak",
    });
    expect(fetched).toHaveBeenCalledWith("/api/events/photos/clean-up", expect.objectContaining({ method: "POST" }));
    expect(said).not.toHaveBeenCalled();
  });

  it("does the same for a change that tells people", async () => {
    checkTell.mockResolvedValue("ask");
    const { container, submit } = await mount(PHOTO);
    await pickPhoto(container);
    const place = container.querySelector<HTMLInputElement>("#location")!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(place, "The hall");
    await act(async () => place.dispatchEvent(new Event("input", { bubbles: true })));
    await submit();
    expect(uploadImage).not.toHaveBeenCalled();
    const save = [...document.querySelectorAll('[role="dialog"] button')].find((b) => b.textContent === "Save changes") as HTMLElement;
    await act(async () => save.click());
    expect(actAndTell).toHaveBeenCalledOnce();
    expect(JSON.stringify(actAndTell.mock.calls[0][0])).not.toContain("cover_photo");
    expect(coverWrites()).toHaveLength(1);
  });

  it("keeps the present photo when the upload fails, and says so", async () => {
    uploadImage.mockRejectedValue(new Error("offline"));
    const { container, submit } = await mount(PHOTO);
    await pickPhoto(container);
    await describeIt("An elm");
    await submit();
    expect(coverWrites()).toEqual([]);
    expect(said).toHaveBeenCalledExactlyOnceWith("Couldn't upload the photo. Try again.");
    expect(replace).toHaveBeenCalledOnce();
  });

  it.each([
    ["is refused", { code: "57014" }],
    ["lands on no row", null],
  ])("says so when the write of a new photo %s", async (_name, error) => {
    refuseCover(error);
    const { container, submit } = await mount(PHOTO);
    await pickPhoto(container);
    await submit();
    expect(said).toHaveBeenCalledExactlyOnceWith("Couldn't upload the photo. Try again.");
    expect(fetched).not.toHaveBeenCalled();
  });

  it("removes the photo and its words in one write", async () => {
    const { submit } = await mount(PHOTO);
    await press("Remove cover photo");
    await submit();
    expect(coverWrites()).toEqual([{ cover_photo_url: null, cover_photo_shape: null, cover_photo_description: null }]);
    expect(fetched).toHaveBeenCalledOnce();
  });

  it("removes no file when the removal fails, and says so", async () => {
    refuseCover({ code: "57014" });
    const { submit } = await mount(PHOTO);
    await press("Remove cover photo");
    await submit();
    expect(said).toHaveBeenCalledExactlyOnceWith("Couldn't remove the photo. Try again.");
    expect(fetched).not.toHaveBeenCalled();
  });

  it("saves the words alone before the event, only for the photo they are about", async () => {
    const { submit } = await mount(PHOTO);
    await describeIt("");
    await submit();
    expect(update.mock.calls.map(([row]) => row)).toEqual([{ cover_photo_description: null }, expect.objectContaining({ title: "Supper" })]);
    expect(filters).toContainEqual(["cover_photo_url", "https://x/old.jpg"]);
    expect(uploadImage).not.toHaveBeenCalled();
  });

  it("stays on the form when the words can't be saved, and sends them again", async () => {
    refuseCover({ code: "57014" });
    const { submit } = await mount(PHOTO);
    await describeIt("An elm");
    await submit();
    expect(said).toHaveBeenCalledOnce();
    expect(replace).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledOnce();
    // The first write may have landed, so going back to the first words is sent too.
    await describeIt("An oak");
    update.mockReset();
    writeError = null;
    landed = [{ id: "e1" }];
    await submit();
    expect(coverWrites()).toEqual([{ cover_photo_description: "An oak" }]);
  });

  const THEIRS = { ...PHOTO, cover_photo_url: "https://x/theirs.jpg", cover_photo_description: "A lake" } as Event;
  const NO_PHOTO = { ...event, cover_photo_url: null, cover_photo_shape: null, cover_photo_description: null } as Event;
  const wordsShown = () => mounted!.container.querySelector<HTMLTextAreaElement>("#cover_photo_description")?.value;

  it.each([
    ["changed", THEIRS, "A lake"],
    ["removed", NO_PHOTO, undefined],
  ])("shows the event's present photo once another host has %s the one its words were about", async (_name, now, words) => {
    refuseCover(null);
    const { submit, render } = await mount(PHOTO);
    await describeIt("An elm");
    await submit();
    expect(said).toHaveBeenCalledOnce();
    expect(refresh).toHaveBeenCalledOnce();
    await render([], undefined, now);
    expect(wordsShown()).toBe(words);
    expect(button("Remove cover photo") === undefined).toBe(words === undefined);
    update.mockReset();
    landed = [{ id: "e1" }];
    await submit();
    expect(coverWrites()).toEqual([]);
    expect(update).toHaveBeenCalledOnce();
  });

  it("closes the question about people when the photo its words were about is gone", async () => {
    checkTell.mockResolvedValue("ask");
    refuseCover(null);
    const { container, submit, render } = await mount(PHOTO);
    await describeIt("An elm");
    const place = container.querySelector<HTMLInputElement>("#location")!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(place, "The hall");
    await act(async () => place.dispatchEvent(new Event("input", { bubbles: true })));
    await submit();
    const save = [...document.querySelectorAll('[role="dialog"] button')].find((b) => b.textContent === "Save changes") as HTMLElement;
    await act(async () => save.click());
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    await render([], undefined, NO_PHOTO);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(actAndTell).not.toHaveBeenCalled();
  });

  it("keeps a newly picked photo, and a removal, when another host has changed the photo", async () => {
    const { container, submit, render } = await mount(PHOTO);
    await pickPhoto(container);
    await render([], undefined, THEIRS);
    await submit();
    expect(coverWrites()).toEqual([expect.objectContaining({ cover_photo_url: "https://x/new.jpg", cover_photo_description: "An oak" })]);
    act(() => mounted!.root.unmount());
    mounted!.container.remove();

    update.mockReset();
    const again = await mount(PHOTO);
    await press("Remove cover photo");
    await again.render([], undefined, THEIRS);
    await again.submit();
    expect(coverWrites()).toEqual([expect.objectContaining({ cover_photo_url: null })]);
  });

  it("has no control for a date saved on its own, or while one date is edited", async () => {
    await mount({ ...event, series_id: "s1", series_occurrence_date: event.start_time } as Event);
    expect(button("Add cover photo")).toBeUndefined();
    act(() => mounted!.root.unmount());
    mounted!.container.remove();

    search = new URLSearchParams(`occurrence=${encodeURIComponent(event.start_time)}`);
    const { container, submit } = await mount({ ...PHOTO, recurrence_frequency: "weekly", recurrence_interval: 1 } as Event);
    await pickPhoto(container);
    await pickScope(container, "This date only");
    expect(button("Change cover photo")).toBeUndefined();
    await submit();
    expect(uploadImage).not.toHaveBeenCalled();
    expect(coverWrites()).toEqual([]);
  });
});
