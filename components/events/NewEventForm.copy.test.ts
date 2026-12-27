// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CoHost, HostPerson } from "@/lib/events/coHosts";
import { CHOOSE_DATE, NOT_ALL_COPIED } from "@/lib/events/copyEvent";
import { COPY_COLUMNS } from "@/lib/events/copyEventColumns";
import type { EventCopySource } from "@/lib/events/copySource";
import { COVER_UPLOAD_FAILED } from "@/lib/events/coverPhoto";
import type { Database } from "@/lib/supabase/database.types";
import type { Event } from "@/lib/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Failure = { code: string } | null;
let calls: { fn: string; args: Record<string, unknown> }[];
let failures: Record<string, Failure>;
/** Holds back the answer to adding an item. */
let itemHeld: Promise<void> | null;
let members: string[];
const push = vi.fn();
const { uploadImage, toast } = vi.hoisted(() => ({
  uploadImage: vi.fn(),
  toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() },
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, refresh: () => {} }),
  useSearchParams: () => new URLSearchParams("copy=first"),
}));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/components/ui/select", () => import("@/components/ui/select.mock"));
vi.mock("@/components/GoogleMapsScript", () => ({ GoogleMapsScript: () => null }));
vi.mock("@/components/events/LocationInput", () => ({
  LocationInput: ({ id, name, value }: { id: string; name: string; value: string }) =>
    createElement("input", { id, name, defaultValue: value }),
}));
vi.mock("@/lib/storage/upload", () => ({ uploadImage, mintSignedUrls: async (urls: (string | null)[]) => urls }));
vi.mock("@/components/events/CoverPhotoCropStep", () => ({ CoverPhotoCropStep: () => null }));
vi.mock("@/lib/people/hiddenPeopleClient", () => ({ fetchHiddenPeople: async () => ({ data: [], error: null }) }));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    auth: { getUser: async () => ({ data: { user: { id: "me" } } }) },
    rpc: async (fn: string, args: Record<string, unknown>) => {
      calls.push({ fn, args });
      if (fn === "event_item_add") await itemHeld;
      return { data: null, error: failures[fn] ?? null };
    },
    from: (table: string) => {
      const write = (args: Record<string, unknown>) => {
        calls.push({ fn: table, args });
        const answer = { data: [{ id: "new" }], error: failures[table] ?? null };
        const chain = { eq: () => chain, select: async () => answer, then: (done: (a: typeof answer) => unknown) => done(answer) };
        return chain;
      };
      const read = {
        select: () => read,
        eq: () => read,
        in: () => read,
        order: () => read,
        range: async (start: number) => ({ data: start ? [] : members.map((id) => ({ profiles: person(id) })), error: null }),
      };
      return { insert: write, update: write, ...read };
    },
  }),
}));

const { NewEventForm } = await import("./NewEventForm");

const person = (id: string): HostPerson => ({
  id,
  first_name: id,
  last_name: "Bell",
  preferred_name: null,
  suffix: null,
  avatar_url: null,
});
const host = (id: string): CoHost => ({ id, person: person(id) });

/** Every setting on something other than what a new event starts with. */
const EVENT: Event & Database["public"]["Tables"]["events"]["Row"] = {
  id: "first",
  org_id: "o1",
  group_id: "g1",
  calendar_id: "c0",
  created_by: "maker",
  created_at: "2026-01-01T00:00:00.000Z",
  title: "Supper",
  description: "Bring a chair",
  location: "Hall",
  parking: "Behind the hall",
  entrance: "Side door",
  accessibility: "A ramp",
  contact_profile_id: "leader",
  start_time: "2026-06-06T00:00:00.000Z",
  end_time: "2026-06-06T02:30:00.000Z",
  is_rsvp_enabled: true,
  show_attendee_list: false,
  show_maker_as_host: false,
  chat_enabled: true,
  ask_head_counts: true,
  allow_others: true,
  others_limit: 3,
  ask_childcare: true,
  ask_food_needs: true,
  spot_limit: 12,
  reply_by: "2026-06-01T00:00:00.000Z",
  members_add_items: true,
  cover_photo_url: "o1/events/first/a.jpg",
  cover_photo_shape: "wide",
  cover_photo_description: "A long table",
  recurrence_frequency: "monthly",
  recurrence_interval: 2,
  recurrence_end_mode: "count",
  recurrence_count: 7,
  recurrence_until: null,
  meeting_url: "https://meet.example/abc",
  meeting_id: "123",
  meeting_passcode: "456",
  meeting_show_on_dashboard: false,
  meeting_lead_minutes: 30,
  reminder_days_before: 7,
  calendar_meeting_details: false,
  calendar_event_notes: false,
  calendar_event_location: false,
  series_id: null,
  series_occurrence_date: null,
  series_home_date: null,
  series_added_date: null,
  series_slot: null,
  series_step: null,
  is_cancelled: false,
  date_cancelled_at: null,
  cancel_placeholder: false,
  cancel_hidden: false,
  event_cancelled_at: "2026-06-02T00:00:00.000Z",
  event_cancel_shown_until: null,
};
const ONCE = { recurrence_frequency: null, recurrence_interval: 1, recurrence_end_mode: null, recurrence_count: null } as const;
const PHOTO = new File(["photo"], "cover.jpg", { type: "image/jpeg" });
const QUESTION = { id: "q9", kind: "choice" as const, prompt: "Meal", is_required: true, choices: [{ id: "c9", label: "Fish" }, { id: "c8", label: "Soup" }] };

type Copy = EventCopySource & { photo: File | null };
const copyOf = (event: Partial<typeof EVENT> = {}, over: Partial<Copy> = {}): Copy => ({
  event: { ...EVENT, ...event },
  viewerId: "me",
  showAsHost: false,
  membersAddItems: true,
  coHosts: [host("a"), host("b")],
  questions: [QUESTION],
  items: [
    { id: "i1", name: "Chips", needed: 2, everyDate: true },
    { id: "i2", name: "Cake", needed: 1, everyDate: false },
  ],
  cover: { src: "https://signed/a.jpg", shape: "wide", description: "A long table" },
  photo: PHOTO,
  contactChoices: [person("leader"), person("me")],
  messagesOn: true,
  settings: {} as Copy["settings"],
  ...over,
});

let mounted: { root: Root; container: HTMLElement } | null = null;

async function mount(copy: Copy) {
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
        groupSharing: { meetingDetails: true, eventNotes: true, eventLocation: true } as never,
        groupReminders: { enabled: true, defaultDays: 1 },
        messagesOn: copy.messagesOn,
        contactChoices: copy.contactChoices,
        copy,
      }),
    ),
  );
  const input = (id: string) => container.querySelector<HTMLInputElement>(`[id="${id}"]`)!;
  const type = async (id: string, value: string) => {
    const el = input(id);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value);
    await act(async () => el.dispatchEvent(new Event("input", { bubbles: true })));
  };
  const submit = () =>
    act(async () => container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  const press = (name: string) =>
    act(async () =>
      [...container.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name)!.click(),
    );
  return { container, input, type, submit, press, text: () => container.textContent! };
}

const named = (fn: string) => calls.filter((call) => call.fn === fn).map((call) => call.args);
const saved = () => named("event_add_and_tell")[0]._event as Record<string, unknown>;
const checked = (container: HTMLElement, id: string) =>
  container.querySelector(`[aria-describedby="${id}-help"], #${id}`)!.getAttribute("aria-checked");

/** The options that are picked, of every list in the form. */
const chosen = (container: HTMLElement) => [...container.querySelectorAll('[aria-pressed="true"]')].map((b) => b.textContent);

beforeEach(() => {
  calls = [];
  failures = {};
  itemHeld = null;
  members = ["late"];
  vi.clearAllMocks();
  uploadImage.mockImplementation(async (_file: File, _type: string, path: string) => `https://x/${path}.jpg`);
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true })));
  URL.createObjectURL = () => "blob:copied";
  URL.revokeObjectURL = () => {};
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-07-01T12:00:00Z"));
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  act(() => mounted?.root.unmount());
  mounted?.container.remove();
  mounted = null;
});

describe("NewEventForm for a copy", () => {
  // Stored apart from the event's own row, or only by a form that doesn't repeat.
  const ELSEWHERE = ["members_add_items", "cover_photo_url", "cover_photo_shape", "cover_photo_description", "chat_enabled", "show_maker_as_host"];

  it("saves every setting of the first event", async () => {
    const { type, submit } = await mount(copyOf());
    await type("start_time", "2027-01-08");
    await submit();
    const copied = Object.keys(COPY_COLUMNS).filter((column) => COPY_COLUMNS[column as keyof typeof COPY_COLUMNS] === "copied");
    const expected = Object.fromEntries(
      copied.filter((column) => !ELSEWHERE.includes(column)).map((column) => [column, EVENT[column as keyof typeof EVENT]]),
    );
    expect(saved()).toMatchObject(expected);
    expect(saved()).toMatchObject({ show_maker_as_host: false });
    expect(saved()).not.toHaveProperty("chat_enabled");
    expect(named("event_members_add_items_set")).toEqual([{ _event_id: saved().id, _on: true }]);
    const [file, bucket, path] = uploadImage.mock.calls[0];
    expect([file, bucket]).toEqual([PHOTO, "event"]);
    expect(path).toContain(String(saved().id));
    expect(named("events").at(-1)).toMatchObject({ cover_photo_shape: "wide", cover_photo_description: "A long table" });
    expect(named("event_add_and_tell")[0]._questions).toEqual([expect.objectContaining({ prompt: "Meal" })]);
  });

  it("makes a new event of its own, and never names the first one", async () => {
    const { type, submit } = await mount(copyOf());
    await type("start_time", "2027-01-08");
    await submit();
    expect(saved()).toMatchObject({ group_id: "g1", calendar_id: "c1", created_by: "me", reply_by: null, recurrence_until: null });
    for (const [column, kind] of Object.entries(COPY_COLUMNS)) {
      if (kind === "system" && column !== "id") expect(saved()).not.toHaveProperty(column);
    }
    expect(saved().id).not.toBe("first");
    expect(JSON.stringify(calls)).not.toContain("first");
    expect(push).toHaveBeenCalledWith(`/g/g1/calendar/${saved().id}`);
    expect(toast.success).toHaveBeenCalledWith("Event added.");
  });

  it("asks for a date, and makes nothing without one", async () => {
    const { container, input, type, submit, text } = await mount(copyOf());
    expect(input("start_time").value).toBe("");
    expect(input("start_time_clock").value).toBe("19:00");
    expect(input("end_time").value).toBe("");
    await submit();
    expect(calls).toEqual([]);
    const field = input("start_time");
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(field.getAttribute("aria-describedby")).toContain("start_time-error");
    expect(container.querySelector("#start_time-error")!.textContent).toBe(CHOOSE_DATE);
    expect(document.activeElement).toBe(field);
    await type("start_time", "2027-01-08");
    expect(text()).not.toContain(CHOOSE_DATE);
  });

  it("keeps the times and the length once the date is chosen", async () => {
    const { input, type, submit } = await mount(copyOf());
    await type("start_time", "2027-01-08");
    expect([input("end_time").value, input("end_time_clock").value]).toEqual(["2027-01-08", "21:30"]);
    await submit();
    expect(saved()).toMatchObject({ start_time: "2027-01-09T01:00:00.000Z", end_time: "2027-01-09T03:30:00.000Z" });
  });

  it("leaves the end empty when the first event had none", async () => {
    const { input, type, submit } = await mount(copyOf({ end_time: null }));
    await type("start_time", "2027-01-08");
    expect(input("end_time").value).toBe("");
    await submit();
    expect(saved().end_time).toBeNull();
  });

  it("refuses an end that is half filled in", async () => {
    const { type, submit, text } = await mount(copyOf({ end_time: null }));
    await type("start_time", "2027-01-08");
    await type("end_time", "2027-01-08");
    await submit();
    expect(text()).toContain("Enter an end time after the start time.");
    expect(calls).toEqual([]);
  });

  it("leaves Reply by and Repeat until empty, and asks for the second", async () => {
    const once = await mount(copyOf(ONCE));
    expect(once.input("reply_by").value).toBe("");
    act(() => mounted!.root.unmount());
    mounted!.container.remove();
    const { input, type, submit, text } = await mount(
      copyOf({ recurrence_end_mode: "until", recurrence_count: null, recurrence_until: "2027-06-01T00:00:00.000Z" }),
    );
    expect(input("recurrence_until").value).toBe("");
    await type("start_time", "2027-01-08");
    await submit();
    expect(text()).toContain("Enter the date the event stops repeating.");
    expect(calls).toEqual([]);
  });

  it("starts Tell the group as any new event with the same repeat settings does", async () => {
    const once = await mount(copyOf(ONCE));
    await once.type("start_time", "2027-01-08");
    expect(checked(once.container, "tell_group")).toBe("true");
    act(() => mounted!.root.unmount());
    mounted!.container.remove();
    const weekly = await mount(copyOf({ recurrence_frequency: "weekly", recurrence_interval: 1 }));
    await weekly.type("start_time", "2027-01-08");
    expect(checked(weekly.container, "tell_group")).toBe("false");
  });

  it("keeps the chat on for one date, and saves none while Messages is off", async () => {
    const on = await mount(copyOf({ ...ONCE, show_attendee_list: true }));
    await on.type("start_time", "2027-01-08");
    await on.submit();
    expect(saved().chat_enabled).toBe(true);
    act(() => mounted!.root.unmount());
    mounted!.container.remove();
    calls = [];
    const off = await mount(copyOf({ ...ONCE, show_attendee_list: true }, { messagesOn: false }));
    await off.type("start_time", "2027-01-08");
    await off.submit();
    expect(saved().chat_enabled).not.toBe(true);
  });

  it("shows What's needed below Co-hosts, to read only, without saying which dates an item is for", async () => {
    const { container, text } = await mount(copyOf());
    const all = text();
    const order = ["Questions", "Show me as a host", "Co-hosts", "What's needed", "Chips2 needed", "Cake1 needed", "You can change this list", "Send a reminder", "Repeats"];
    const places = order.map((words) => all.indexOf(words));
    expect(places).not.toContain(-1);
    expect([...places].sort((a, b) => a - b)).toEqual(places);
    const list = container.querySelector('section[aria-labelledby="copied-items"]')!;
    expect(list.querySelector("button, input")).toBeNull();
    expect(list.textContent).not.toMatch(/date/);
  });

  it("shows nothing about the list when the first event has no items", async () => {
    expect((await mount(copyOf({}, { items: [] }))).text()).not.toContain("What's needed");
  });

  it("adds items by their kind while it repeats, and all on the one date once Repeats is off", async () => {
    const { input, type, submit } = await mount(copyOf());
    await type("start_time", "2027-01-08");
    await submit();
    const kinds = () => named("event_item_add").map((a) => [a._name, a._needed, a._date, a._every_date]);
    expect(kinds()).toEqual([["Chips", 2, "2027-01-08", true], ["Cake", 1, "2027-01-08", false]]);
    calls = [];
    await act(async () => input("is_recurring").click());
    await submit();
    expect(saved()).toMatchObject({ recurrence_frequency: null });
    expect(kinds()).toEqual([["Chips", 2, "2027-01-08", false], ["Cake", 1, "2027-01-08", false]]);
  });

  it("adds no items and says nothing for a date that has ended", async () => {
    const { type, submit } = await mount(copyOf(ONCE));
    await type("start_time", "2026-06-20");
    await submit();
    expect(named("event_item_add")).toEqual([]);
    expect(toast.success).toHaveBeenCalledWith("Event added.");
  });

  it("holds added and removed co-hosts until the save", async () => {
    const { type, submit, press } = await mount(copyOf());
    await press("Remove a Bell");
    await press("Add co-host");
    await press("Add late Bell");
    expect(calls).toEqual([]);
    await type("start_time", "2027-01-08");
    await submit();
    expect(named("event_hosts").map((row) => row.profile_id)).toEqual(["b", "late"]);
  });

  it("offers whoever made the first event as a co-host, and not the person making the copy", async () => {
    members = ["me", "maker"];
    const { container, press } = await mount(copyOf());
    await press("Add co-host");
    const offered = [...container.querySelectorAll("button")].map((b) => b.getAttribute("aria-label")).filter((name) => name?.startsWith("Add "));
    expect(offered).toEqual(["Add maker Bell"]);
  });

  it("sets a contact who is only a co-host after the co-hosts", async () => {
    const { type, submit } = await mount(copyOf({ contact_profile_id: "a" }));
    await type("start_time", "2027-01-08");
    await submit();
    expect(saved().contact_profile_id).toBeNull();
    const order = calls.map((call) => ("contact_profile_id" in call.args ? "contact" : call.fn));
    expect(order.indexOf("contact")).toBeGreaterThan(order.lastIndexOf("event_hosts"));
    expect(calls[order.indexOf("contact")].args).toEqual({ contact_profile_id: "a" });
  });

  it("starts on No contact for someone who can't host, and goes back to it when the contact is removed", async () => {
    const gone = await mount(copyOf({ contact_profile_id: "maker" }));
    expect(chosen(gone.container)).toContain("No contact");
    act(() => mounted!.root.unmount());
    mounted!.container.remove();
    const { container, type, submit, press } = await mount(copyOf({ contact_profile_id: "a" }));
    expect(chosen(container)).toContain("a Bell");
    await press("Remove a Bell");
    expect(chosen(container)).toContain("No contact");
    await type("start_time", "2027-01-08");
    await submit();
    expect(calls.filter((call) => call.args.contact_profile_id)).toEqual([]);
  });

  it("keeps the form after a failed save, and tries again as the same event", async () => {
    failures = { event_add_and_tell: { code: "" } };
    const { input, type, submit } = await mount(copyOf());
    await type("start_time", "2027-01-08");
    await submit();
    expect(calls).toHaveLength(1);
    expect(push).not.toHaveBeenCalled();
    expect(input("title").value).toBe("Supper");
    failures = {};
    await submit();
    const [first, second] = named("event_add_and_tell").map((args) => (args._event as { id: string }).id);
    expect(second).toBe(first);
    expect(named("event_item_add")).toHaveLength(2);
  });

  it("gives questions and choices new ids in each form opened from the same page, and keeps them for a retry", async () => {
    const copy = copyOf();
    const savedIds = () =>
      named("event_add_and_tell").map((args) =>
        (args._questions as { id: string; choices: { id: string }[] }[]).flatMap((q) => [q.id, ...q.choices.map((c) => c.id)]),
      );
    failures = { event_add_and_tell: { code: "" } };
    const first = await mount(copy);
    // The server draws the form too, so an id made here must not be in it.
    expect(first.input("q9").value).toBe("Meal");
    expect(first.input("c9").value).toBe("Fish");
    await first.type("start_time", "2027-01-08");
    await first.submit();
    failures = {};
    await first.submit();
    act(() => mounted!.root.unmount());
    mounted!.container.remove();
    const second = await mount(copy);
    await second.type("start_time", "2027-01-15");
    await second.submit();
    const [failed, retried, again] = savedIds();
    expect(failed).toHaveLength(3);
    expect(retried).toEqual(failed);
    expect(new Set([...failed, ...again, "q9", "c9", "c8"]).size).toBe(9);
  });

  it("takes no second save until the items and the photo are stored", async () => {
    let release = () => {};
    itemHeld = new Promise((done) => (release = done));
    let stored: (url: string) => void = () => {};
    uploadImage.mockImplementation(() => new Promise((done) => (stored = done)));
    const { container, type, submit } = await mount(copyOf());
    const button = container.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    await type("start_time", "2027-01-08");
    await submit();
    expect(named("event_item_add")).toHaveLength(1);
    expect(button.disabled).toBe(true);
    await act(async () => release());
    expect(named("event_item_add")).toHaveLength(2);
    expect(uploadImage).toHaveBeenCalled();
    expect(button.disabled).toBe(true);
    await act(async () => stored("https://x/a.jpg"));
    expect(push).toHaveBeenCalledTimes(1);
    // The page hasn't changed yet.
    expect(button.disabled).toBe(true);
  });

  it("opens the new event and says what wasn't copied, for a part and for the photo", async () => {
    failures = { event_item_add: { code: "42501" } };
    uploadImage.mockRejectedValue(new Error("no upload"));
    const { type, submit } = await mount(copyOf());
    await type("start_time", "2027-01-08");
    await submit();
    expect(toast.warning).toHaveBeenCalledWith(NOT_ALL_COPIED);
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith(COVER_UPLOAD_FAILED);
    expect(push).toHaveBeenCalledWith(`/g/g1/calendar/${saved().id}`);
  });
});
