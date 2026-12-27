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
  ReminderField: ({ value, onChange, groupOff, hasReplyBy }: { value: number; onChange: (days: number) => void; groupOff: boolean; hasReplyBy: boolean }) =>
    createElement("button", {
      type: "button",
      id: "reminder",
      "data-value": value,
      "data-group-off": groupOff,
      "data-has-reply-by": hasReplyBy,
      onClick: () => onChange(0),
    }),
}));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) },
    rpc: async (fn: string, args: { _event: unknown; _questions: unknown; _tell_group: boolean }) => {
      expect(fn).toBe("event_add_and_tell");
      return insert(args._event, args._questions, args._tell_group);
    },
    from: () => ({
      update: (change: unknown) => {
        coverWrite(change);
        return writing;
      },
    }),
  }),
}));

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
/** What a write of the cover photo lands on. */
let covered: { data: object[]; error: { code: string } | null };
const coverWrite = vi.fn();
const writing = { eq: () => writing, select: async () => covered };

const { NewEventForm } = await import("./NewEventForm");

let mounted: { root: Root; container: HTMLElement } | null = null;

beforeEach(() => {
  contactChoices = HOSTS;
  push.mockReset();
  insert.mockReset();
  coverWrite.mockReset();
  covered = { data: [{ id: "new" }], error: null };
  uploadImage.mockReset().mockImplementation(async (_file: File, _type: string, path: string) => `https://x/${path}.jpg`);
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true })));
  vi.mocked(toast.success).mockReset();
  vi.mocked(toast.error).mockReset();
});

afterEach(() => {
  if (mounted) {
    act(() => mounted!.root.unmount());
    mounted.container.remove();
    mounted = null;
  }
});

const person = (id: string, first: string, last: string) => ({ id, first_name: first, last_name: last, preferred_name: null, suffix: null });
const HOSTS = [person("u2", "Zoe", "Young"), person("u1", "Ruth", "Bell")];
/** Who the form is told can be the contact; null when they couldn't be read. */
let contactChoices: typeof HOSTS | null = HOSTS;

async function mount(groupReminders = { enabled: true, defaultDays: 1 }, messagesOn = false) {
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
        messagesOn,
        contactChoices,
      })
    )
  );
  const input = (id: string) => container.querySelector<HTMLInputElement>(`[id="${id}"]`)!;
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
    insert.mockResolvedValue({ error: null });
    const { type, submit } = await mount();
    await type("title", "Supper");
    await submit();
    expect(insert).toHaveBeenCalledOnce();
    expect(push).toHaveBeenCalledWith(`/g/g1/calendar/${insert.mock.calls[0][0].id}`);
  });

  it("saves the group's default reminder when it is not changed", async () => {
    insert.mockResolvedValue({ error: null });
    const { type, submit, reminder } = await mount({ enabled: false, defaultDays: 7 });
    expect(reminder.dataset.groupOff).toBe("true");
    await type("title", "Supper");
    await submit();
    expect(insert.mock.calls[0][0]).toMatchObject({ reminder_days_before: 7 });
  });

  it("saves the reminder the leader chose", async () => {
    insert.mockResolvedValue({ error: null });
    const { type, submit, reminder } = await mount();
    await act(async () => reminder.click());
    await type("title", "Supper");
    await submit();
    expect(insert.mock.calls[0][0]).toMatchObject({ reminder_days_before: 0 });
  });

  it("tells the reminder about a reply-by date only while the event takes one", async () => {
    const { input, type, reminder } = await mount();
    expect(reminder.dataset.hasReplyBy).toBe("false");
    await type("reply_by", "2026-11-04T12:00");
    expect(reminder.dataset.hasReplyBy).toBe("true");
    await act(async () => input("is_recurring").click());
    expect(reminder.dataset.hasReplyBy).toBe("false");
    await act(async () => input("is_recurring").click());
    await act(async () => input("is_rsvp_enabled").click());
    expect(reminder.dataset.hasReplyBy).toBe("false");
  });

  it("lets the group see who's coming unless it is turned off, and asks only with RSVPs", async () => {
    insert.mockResolvedValue({ error: null });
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

  it("shows the person as a host unless they turn it off, with RSVPs on or off", async () => {
    insert.mockResolvedValue({ error: null });
    const { input, type, submit } = await mount();
    await type("title", "Supper");
    const field = () => mounted!.container.querySelector<HTMLElement>('[aria-describedby="show_maker_as_host-help"]');
    expect(field()!.getAttribute("role")).toBe("switch");
    expect(field()!.getAttribute("aria-checked")).toBe("true");
    expect(mounted!.container.textContent).toContain("Show me as a host");
    expect(mounted!.container.textContent).toContain(
      "Turn this off to leave your name out of Hosted by. You can still edit the event and see every answer."
    );
    await submit();
    expect(insert.mock.calls[0][0]).toMatchObject({ created_by: "u1", show_maker_as_host: true });
    await act(async () => input("is_rsvp_enabled").click());
    expect(field()).not.toBeNull();
    await act(async () => field()!.click());
    await submit();
    expect(insert.mock.calls[1][0]).toMatchObject({ show_maker_as_host: false });
  });

  describe("the chat", () => {
    const field = () => mounted!.container.querySelector<HTMLElement>('[aria-describedby="chat_enabled-help"]');
    const saved = () => insert.mock.calls.at(-1)![0] as Record<string, unknown>;
    const start = async () => {
      insert.mockResolvedValue({ error: null });
      const form = await mount(undefined, true);
      await form.type("title", "Supper");
      return { ...form, click: (id: string) => act(async () => form.input(id).click()) };
    };

    it("is off on a new event, and saves the host's choice", async () => {
      const { submit } = await start();
      expect(field()!.getAttribute("aria-checked")).toBe("false");
      expect(mounted!.container.textContent).not.toContain("Turning it off hides the chat");
      await submit();
      expect(saved()).toMatchObject({ chat_enabled: false });
      await act(async () => field()!.click());
      expect(mounted!.container.textContent).toContain("Turning it off hides the chat");
      await submit();
      expect(saved()).toMatchObject({ chat_enabled: true });
    });

    it("goes away when the event repeats, which saves no chat", async () => {
      const { submit, click } = await start();
      await act(async () => field()!.click());
      await click("is_recurring");
      expect(field()).toBeNull();
      await submit();
      expect(saved()).not.toHaveProperty("chat_enabled");
    });

    it("can't be used, and says why, while the group can't see who's coming", async () => {
      const { submit } = await start();
      await act(async () => field()!.click());
      await act(async () =>
        mounted!.container.querySelector<HTMLElement>('[aria-describedby="show_attendee_list-help"]')!.click(),
      );
      expect(field()!.getAttribute("aria-checked")).toBe("false");
      expect(field()!.hasAttribute("data-disabled")).toBe(true);
      expect(mounted!.container.textContent).toContain("Turn on “Let the group see who's coming” to use the chat.");
      await submit();
      expect(saved()).not.toHaveProperty("chat_enabled");
    });

    it("isn't offered without RSVPs, or in a church with Messages off", async () => {
      const { click } = await start();
      await click("is_rsvp_enabled");
      expect(field()).toBeNull();
      act(() => mounted!.root.unmount());
      mounted!.container.remove();
      await mount();
      expect(field()).toBeNull();
    });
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

describe("NewEventForm cover photo", () => {
  beforeEach(() => insert.mockResolvedValue({ error: null }));

  it("stores the photo once the event is added, with its shape and description", async () => {
    const { type, submit } = await mount();
    await type("title", "Supper");
    await pickPhoto(mounted!.container);
    const words = mounted!.container.querySelector<HTMLTextAreaElement>("#cover_photo_description")!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(words, " An oak ");
    await act(async () => words.dispatchEvent(new Event("input", { bubbles: true })));
    await submit();
    const id = insert.mock.calls[0][0].id;
    expect(insert.mock.calls[0][0]).not.toHaveProperty("cover_photo_url");
    expect(insert.mock.invocationCallOrder[0]).toBeLessThan(uploadImage.mock.invocationCallOrder[0]);
    expect(uploadImage.mock.calls[0][2]).toMatch(new RegExp(`^events/${id}/`));
    expect(coverWrite).toHaveBeenCalledExactlyOnceWith({
      cover_photo_url: `https://x/${uploadImage.mock.calls[0][2]}.jpg`,
      cover_photo_shape: "card",
      cover_photo_description: "An oak",
    });
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("adds the event without the photo when the upload fails, and says so", async () => {
    uploadImage.mockRejectedValue(new Error("offline"));
    const { type, submit } = await mount();
    await type("title", "Supper");
    await pickPhoto(mounted!.container);
    await submit();
    expect(coverWrite).not.toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalledWith("Event added.");
    expect(toast.error).toHaveBeenCalledExactlyOnceWith("Couldn't upload the photo. Try again.");
    expect(push).toHaveBeenCalledWith(`/g/g1/calendar/${insert.mock.calls[0][0].id}`);
  });

  it("uploads nothing when the event itself isn't added", async () => {
    insert.mockResolvedValue({ error: { code: "42501" } });
    const { type, submit } = await mount();
    await type("title", "Supper");
    await pickPhoto(mounted!.container);
    await submit();
    expect(uploadImage).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
  });
});

describe("NewEventForm head counts", () => {
  const OFF = { ask_head_counts: false, allow_others: false, others_limit: 1, ask_childcare: false };

  it("saves them off unless the leader turns them on", async () => {
    insert.mockResolvedValue({ error: null });
    const { type, submit } = await mount();
    await type("title", "Supper");
    await submit();
    expect(insert.mock.calls[0][0]).toMatchObject(OFF);
  });

  it("saves what the leader turned on", async () => {
    insert.mockResolvedValue({ error: null });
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

describe("NewEventForm questions", () => {
  const container = () => mounted!.container;
  const button = (label: string) =>
    [...container().querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === label);
  const press = (label: string) => act(async () => button(label)!.click());
  const question = (n: number) => container().querySelector<HTMLElement>(`[role="group"][aria-label="Question ${n}"]`)!;
  const inputs = (n: number) => [...question(n).querySelectorAll<HTMLInputElement>('input[aria-required="true"]')];

  beforeEach(() => insert.mockResolvedValue({ error: null }));

  it("offers no fourth question, and none without RSVPs", async () => {
    const { input } = await mount();
    for (let i = 0; i < 3; i++) await press("Add question");
    expect(button("Add question")).toBeUndefined();
    await act(async () => input("is_rsvp_enabled").click());
    expect(container().textContent).not.toContain("Up to 3 questions.");
    expect(input("ask_food_needs")).toBeNull();
  });

  it("stops at ten choices and never deletes the last", async () => {
    await mount();
    await press("Add question");
    await press("Choose one");
    expect(inputs(1)).toHaveLength(3);
    for (let i = 2; i < 10; i++) await press("Add choice");
    expect(button("Add choice")).toBeUndefined();
    for (let i = 10; i > 1; i--) await press(`Delete choice ${i}`);
    expect(button("Delete choice 1")).toBeUndefined();
  });

  it("marks and moves to an empty question or choice, without saving", async () => {
    const { type, submit } = await mount();
    await type("title", "Supper");
    await press("Add question");
    await press("Choose one");
    await submit();
    expect(insert).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(inputs(1)[0]);
    expect(question(1).textContent).toContain("Enter a question.");
    expect(question(1).textContent).toContain("Enter a choice.");
    await type(inputs(1)[0].id, "Meal");
    expect(question(1).textContent).not.toContain("Enter a question.");
    expectRequiredConvention(container());
  });

  it("saves the event and its questions in one call", async () => {
    const { input, type, submit } = await mount();
    await type("title", "Supper");
    await act(async () => input("ask_food_needs").click());
    await press("Add question");
    await press("Choose one");
    const [prompt, first, second] = inputs(1);
    await type(prompt.id, " Meal ");
    await type(first.id, "Chicken");
    await type(second.id, "Vegetarian");
    await act(async () => question(1).querySelector<HTMLElement>('[role="checkbox"]')!.click());
    await submit();
    expect(insert.mock.calls[0][0]).toMatchObject({ ask_food_needs: true });
    expect(insert.mock.calls[0][1]).toEqual([
      {
        id: prompt.id,
        kind: "choice",
        prompt: "Meal",
        is_required: true,
        choices: [
          { id: first.id, label: "Chicken" },
          { id: second.id, label: "Vegetarian" },
        ],
      },
    ]);
    expect(push).toHaveBeenCalled();
  });

  it("says so when the add fails, and adding again continues the same event", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    insert.mockResolvedValueOnce({ error: { code: "", message: "Failed to fetch" } });
    const { type, submit } = await mount();
    await type("title", "Supper");
    await press("Add question");
    await type(inputs(1)[0].id, "Song");
    await submit();
    expect(toast.error).toHaveBeenCalledOnce();
    expect(push).not.toHaveBeenCalled();
    await submit();
    const [first, again] = insert.mock.calls;
    expect(first[0].id).toMatch(/^[0-9a-f-]{36}$/);
    expect(again[0].id).toBe(first[0].id);
    expect(push).toHaveBeenCalledOnce();
  });
});

describe("NewEventForm spots and reply-by date", () => {
  const field = (id: string) => mounted!.container.querySelector<HTMLInputElement>(`#${id}`);

  it("saves both, and neither when left empty", async () => {
    insert.mockResolvedValue({ error: null });
    const { type, submit } = await mount();
    await type("title", "Supper");
    await submit();
    expect(insert.mock.calls[0][0]).toMatchObject({ spot_limit: null, reply_by: null });
    await type("start_time", "2031-11-02T17:00");
    await type("spot_limit", "10");
    await type("reply_by", "2031-11-01T17:00");
    await submit();
    expect(insert.mock.calls[1][0]).toMatchObject({ spot_limit: 10, reply_by: "2031-11-01T22:00:00.000Z" });
  });

  it("marks and moves to a limit below 1 and a reply-by time after the start, without saving", async () => {
    const { type, submit } = await mount();
    await type("title", "Supper");
    await type("start_time", "2031-11-02T17:00");
    await type("spot_limit", "0");
    await type("reply_by", "2031-11-02T17:00");
    await submit();
    expect(insert).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(field("spot_limit"));
    const text = mounted!.container.textContent;
    expect(text).toContain("Enter a number of 1 or more.");
    expect(text).toContain("Pick a reply-by time before the event starts.");
    await type("spot_limit", "5");
    expect(mounted!.container.textContent).not.toContain("Enter a number of 1 or more.");
  });

  it("offers no reply-by date on an event that repeats, and saves none", async () => {
    insert.mockResolvedValue({ error: null });
    const { input, type, submit } = await mount();
    await type("title", "Supper");
    await type("reply_by", "2020-01-01T17:00");
    await act(async () => input("is_recurring").click());
    expect([!!field("spot_limit"), !!field("reply_by")]).toEqual([true, false]);
    await submit();
    expect(insert.mock.calls[0][0]).toMatchObject({ reply_by: null });
  });

  it("shows neither without RSVPs", async () => {
    const { input } = await mount();
    await act(async () => input("is_rsvp_enabled").click());
    expect([field("spot_limit"), field("reply_by")]).toEqual([null, null]);
  });
});

describe("NewEventForm repeat every", () => {
  const pick = (label: string) =>
    act(async () => [...document.querySelectorAll("button")].find((b) => b.textContent === label)!.click());
  const line = () => mounted!.container.querySelector('[data-testid="repeats-line"]')?.textContent ?? null;
  const ERROR = "Enter a number from 1 to 12.";

  it("shows only while Repeats is on, starts at 1 and sits before How often with no step buttons", async () => {
    const { input } = await mount();
    expect(input("recurrence_interval")).toBeNull();
    await act(async () => input("is_recurring").click());
    const every = input("recurrence_interval");
    expect(every.value).toBe("1");
    expect(every.type).toBe("text");
    expect(every.getAttribute("inputmode")).toBe("numeric");
    expect(mounted!.container.querySelector('label[for="recurrence_interval"]')!.textContent).toBe("Every");
    const cell = every.parentElement!;
    expect(cell.querySelector("button")).toBeNull();
    const howOften = mounted!.container.querySelector('label[for="recurrence_frequency"]')!;
    expect(cell.compareDocumentPosition(howOften) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(cell.parentElement).toBe(howOften.parentElement!.parentElement);
  });

  it("says the result in words, and follows the number and How often", async () => {
    const { input, type } = await mount();
    await act(async () => input("is_recurring").click());
    expect(line()).toBe("Repeats weekly");
    await type("recurrence_interval", "2");
    expect(line()).toBe("Repeats every 2 weeks");
    await pick("Monthly");
    expect(line()).toBe("Repeats every 2 months");
    await type("recurrence_interval", "1");
    expect(line()).toBe("Repeats monthly");
  });

  it.each(["", "0", "13", "1.5"])("marks and moves to %j, hides the line and does not save", async (typed) => {
    const { input, type, submit } = await mount();
    await type("title", "Supper");
    await act(async () => input("is_recurring").click());
    await type("recurrence_interval", typed);
    expect(line()).toBeNull();
    await submit();
    expect(insert).not.toHaveBeenCalled();
    const every = input("recurrence_interval");
    expect(every.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(every.getAttribute("aria-describedby")!)!.textContent).toBe(ERROR);
    expect(document.activeElement).toBe(every);
    expect(line()).toBeNull();
    await type("recurrence_interval", "2");
    expect(mounted!.container.textContent).not.toContain(ERROR);
    expect(line()).toBe("Repeats every 2 weeks");
  });

  it("saves the chosen number", async () => {
    insert.mockResolvedValue({ error: null });
    const { input, type, submit } = await mount();
    await type("title", "Supper");
    await act(async () => input("is_recurring").click());
    await type("recurrence_interval", "2");
    await submit();
    expect(insert.mock.calls[0][0]).toMatchObject({ recurrence_frequency: "weekly", recurrence_interval: 2 });
  });

  it("saves 1 when the number is left alone", async () => {
    insert.mockResolvedValue({ error: null });
    const { input, type, submit } = await mount();
    await type("title", "Supper");
    await act(async () => input("is_recurring").click());
    await submit();
    expect(insert.mock.calls[0][0]).toMatchObject({ recurrence_frequency: "weekly", recurrence_interval: 1 });
  });

  it("saves a one-time event when Repeats is turned off over a number it would refuse", async () => {
    insert.mockResolvedValue({ error: null });
    const { input, type, submit } = await mount();
    await type("title", "Supper");
    await act(async () => input("is_recurring").click());
    await type("recurrence_interval", "13");
    await submit();
    expect(insert).not.toHaveBeenCalled();
    await act(async () => input("is_recurring").click());
    await submit();
    expect(insert.mock.calls[0][0]).toMatchObject({ recurrence_frequency: null, recurrence_interval: 1 });
  });

  it("saves a one-time event with the number 1 when Repeats is turned off over a number it would accept", async () => {
    insert.mockResolvedValue({ error: null });
    const { input, type, submit } = await mount();
    await type("title", "Supper");
    await act(async () => input("is_recurring").click());
    await type("recurrence_interval", "2");
    await act(async () => input("is_recurring").click());
    await submit();
    expect(insert.mock.calls[0][0]).toMatchObject({ recurrence_frequency: null, recurrence_interval: 1 });
  });
});

describe("NewEventForm Tell the group", () => {
  const field = () => mounted!.container.querySelector<HTMLElement>('[aria-describedby="tell_group-help"]')!;
  const help = () => mounted!.container.querySelector("#tell_group-help")!.textContent;
  const on = () => field().getAttribute("aria-checked") === "true";
  const told = () => insert.mock.calls.at(-1)![2] as boolean;
  const pick = (label: string) =>
    act(async () => [...document.querySelectorAll("button")].find((b) => b.textContent === label)!.click());

  beforeEach(() => {
    // Before the date the form opens on, 2026-11-05 at 9:00 in Chicago.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-01T12:00:00Z"));
    insert.mockResolvedValue({ error: null });
  });
  afterEach(() => vi.useRealTimers());

  it("starts on for a one-time event, with RSVPs on or off, and tells the group on save", async () => {
    const { input, type, submit } = await mount();
    expect(on()).toBe(true);
    expect(help()).toBe("Members of Group get one notification or email about this event.");
    await act(async () => input("is_rsvp_enabled").click());
    expect(on()).toBe(true);
    await type("title", "Supper");
    await submit();
    expect(told()).toBe(true);
  });

  it("starts off for a daily and a weekly event, and on for a monthly and a yearly one", async () => {
    const { input } = await mount();
    await act(async () => input("is_recurring").click());
    expect(on()).toBe(false);
    expect(help()).toBe("Nobody is told about this event.");
    for (const [often, starts] of [["Monthly", true], ["Daily", false], ["Yearly", true], ["Weekly", false]] as const) {
      await pick(often);
      expect([often, on()]).toEqual([often, starts]);
    }
    await act(async () => input("is_recurring").click());
    expect(on()).toBe(true);
  });

  it("follows Every: on at every 2 weeks and every 8 days, off at every week and every 7 days", async () => {
    const { input, type } = await mount();
    await act(async () => input("is_recurring").click());
    expect(on()).toBe(false);
    await type("recurrence_interval", "2");
    expect(on()).toBe(true);
    await type("recurrence_interval", "1");
    expect(on()).toBe(false);
    await pick("Daily");
    await type("recurrence_interval", "7");
    expect(on()).toBe(false);
    await type("recurrence_interval", "8");
    expect(on()).toBe(true);
  });

  it("keeps the person's choice once they touch it, whatever Every becomes", async () => {
    const { input, type } = await mount();
    await act(async () => input("is_recurring").click());
    await type("recurrence_interval", "2");
    await act(async () => field().click());
    expect(on()).toBe(false);
    await type("recurrence_interval", "1");
    await type("recurrence_interval", "3");
    expect(on()).toBe(false);
  });

  it("keeps the person's choice once they touch it, whatever How often becomes", async () => {
    const { input, type, submit } = await mount();
    await act(async () => input("is_recurring").click());
    await act(async () => field().click());
    expect(on()).toBe(true);
    await pick("Daily");
    expect(on()).toBe(true);
    await type("title", "Supper");
    await submit();
    expect(told()).toBe(true);

    await act(async () => field().click());
    await pick("Monthly");
    await act(async () => input("is_recurring").click());
    expect(on()).toBe(false);
    await submit();
    expect(told()).toBe(false);
  });

  it("is off and can't be used once the start has passed, says why, and tells nobody", async () => {
    const { type, submit } = await mount();
    await type("start_time", "2026-10-31T09:00");
    expect(on()).toBe(false);
    expect(field().hasAttribute("data-disabled")).toBe(true);
    expect(help()).toBe("This event has already started, so nobody is told.");
    await type("title", "Supper");
    await submit();
    expect(told()).toBe(false);
  });

  it("works again when the start moves to the future, with the starting value or the person's choice", async () => {
    const { type } = await mount();
    await type("start_time", "2026-10-31T09:00");
    await type("start_time", "2026-11-06T09:00");
    expect([on(), field().hasAttribute("data-disabled")]).toEqual([true, false]);
    await act(async () => field().click());
    await type("start_time", "2026-10-31T09:00");
    expect(on()).toBe(false);
    await type("start_time", "2026-11-06T09:00");
    expect([on(), field().hasAttribute("data-disabled")]).toEqual([false, false]);
  });

  it("stays on screen, and usable, while the start is cleared to enter another", async () => {
    const { type } = await mount();
    await type("title", "Supper");
    await type("start_time", "");
    expect([on(), field().hasAttribute("data-disabled")]).toEqual([true, false]);
    expect(mounted!.container.querySelector<HTMLInputElement>("#title")!.value).toBe("Supper");
    await type("start_time", "2026-10-31T09:00");
    expect(help()).toBe("This event has already started, so nobody is told.");
  });

  it("tells nobody when the start passes while the form is open", async () => {
    const { type, submit } = await mount();
    await type("title", "Supper");
    expect(on()).toBe(true);
    vi.setSystemTime(new Date("2026-11-06T12:00:00Z"));
    await submit();
    expect(told()).toBe(false);
  });
});

describe("NewEventForm getting there", () => {
  const write = async (id: string, value: string) => {
    const el = mounted!.container.querySelector<HTMLTextAreaElement>(`#${id}`)!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(el, value);
    await act(async () => el.dispatchEvent(new Event("input", { bubbles: true })));
  };
  const pick = (label: string) =>
    act(async () => [...mounted!.container.querySelectorAll("button")].find((b) => b.textContent === label)!.click());
  const saved = () => insert.mock.calls.at(-1)![0] as Record<string, unknown>;
  const LINE = "These are saved for every date.";

  it("shows the four fields directly after Location, with RSVPs on and off", async () => {
    const { input } = await mount();
    const fields = () =>
      [...mounted!.container.querySelectorAll("input[id], textarea[id], label[for='contact_profile_id']")].map(
        (el) => el.id || el.getAttribute("for"),
      );
    const after = (ids: (string | null)[]) => ids.slice(ids.indexOf("location") + 1, ids.indexOf("location") + 5);
    expect(after(fields())).toEqual(["parking", "entrance", "accessibility", "contact_profile_id"]);
    await act(async () => input("is_rsvp_enabled").click());
    expect(after(fields())).toEqual(["parking", "entrance", "accessibility", "contact_profile_id"]);
    await pick("Ruth Bell");
    expect([...mounted!.container.querySelectorAll("button")].find((b) => b.textContent === "Ruth Bell")!.getAttribute("aria-pressed")).toBe("true");
  });

  it("adds the event with what was entered, a blank as null", async () => {
    insert.mockResolvedValue({ error: null });
    const { type, submit } = await mount();
    await type("title", "Supper");
    await submit();
    expect(saved()).toMatchObject({ parking: null, entrance: null, accessibility: null, contact_profile_id: null });
    await write("parking", " Lot B.\nNot the street. ");
    await write("entrance", "  ");
    await write("accessibility", "Ramp at the back");
    await pick("Zoe Young");
    await submit();
    expect(saved()).toMatchObject({
      parking: "Lot B.\nNot the street.",
      entrance: null,
      accessibility: "Ramp at the back",
      contact_profile_id: "u2",
    });
    await pick("No contact");
    await submit();
    expect(saved()).toMatchObject({ contact_profile_id: null });
  });

  it("keeps a contact when RSVPs are turned off", async () => {
    insert.mockResolvedValue({ error: null });
    const { input, type, submit } = await mount();
    await type("title", "Supper");
    await pick("Ruth Bell");
    await act(async () => input("is_rsvp_enabled").click());
    await submit();
    expect(saved()).toMatchObject({ is_rsvp_enabled: false, contact_profile_id: "u1" });
  });

  it("says the four are saved for every date only while the event repeats", async () => {
    const { input } = await mount();
    expect(mounted!.container.textContent).not.toContain(LINE);
    await act(async () => input("is_recurring").click());
    expect(mounted!.container.textContent).toContain(LINE);
    await act(async () => input("is_recurring").click());
    expect(mounted!.container.textContent).not.toContain(LINE);
  });

  it("sends no contact when the hosts couldn't be read", async () => {
    contactChoices = null;
    insert.mockResolvedValue({ error: null });
    const { type, submit } = await mount();
    await type("title", "Supper");
    await write("parking", "Lot B");
    await submit();
    expect(saved()).toMatchObject({ parking: "Lot B" });
    expect(saved()).not.toHaveProperty("contact_profile_id");
  });
});
