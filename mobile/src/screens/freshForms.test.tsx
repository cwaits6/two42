import { act, fireEvent, screen } from "@testing-library/react-native";
import type { ComponentType } from "react";
import { AppState } from "react-native";

import PrayerForm from "@/app/(member)/g/[groupId]/group/prayer/new";
import EditHousehold from "@/app/(member)/profile/household-edit";
import { backend } from "@/services";
import { formTitle, MESSAGE_LABEL } from "@/shared/hostMessages";

import { EventFormScreen } from "./calendar/EventForm";
import { ItemForm } from "./calendar/ItemForm";
import { SendMessageForm } from "./calendar/SendMessageForm";
import { NewMessage } from "./messages/NewMessage";
import { EmailTeamForm } from "./serving/EmailTeamForm";
import { TeamAboutForm } from "./serving/TeamAboutForm";
import { TeamItemForm } from "./serving/TeamItemForm";
import { page as inGroup, show, signIn, world } from "./testPages";

jest.mock("expo-router", () => jest.requireActual("./testPages").routerMock());
jest.mock("expo-router/react-navigation", () => ({ useHeaderHeight: () => 0 }));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock("expo-contacts", () => ({}));
jest.mock("expo-blur", () => ({ BlurView: () => null }));
jest.mock("@/ui/Avatar", () => ({ Avatar: () => null }));
jest.mock("@/ui/Icon", () => ({ Icon: () => null, useToolbarIcon: () => () => undefined, toolbarIcon: () => undefined }));
jest.mock("@/screens/TabHeader", () => ({ TabHeader: () => null }));
jest.mock("@/data/photoLinks", () => ({ usePhotoLinkState: () => null, usePhotoLink: () => null }));
jest.mock("@/member/MemberContext", () => jest.requireActual("./testPages").memberMock());
jest.mock("@/services", () => jest.requireActual("./testPages").servicesMock());
jest.mock("expo-crypto", () => ({ randomUUID: () => jest.requireActual("node:crypto").randomUUID() }));
jest.mock("@expo/ui/community/datetime-picker", () => ({ __esModule: true, default: () => null }));

const appState = jest.spyOn(AppState, "addEventListener");
const OLD = "What was stored before";
const NEW = "What another person saved";

let teamId: string;
let eventId: string;

beforeEach(async () => {
  await signIn(backend, "henry.mockingham@example.test");
  const [group] = world.groups;
  teamId = (await backend.servingTeams(world.viewer, group)).teams[0].id;
  eventId = (await backend.upcomingEvents(world.viewer, group.groupId)).find((event) => event.is_rsvp_enabled)!.id;
});

type Form = {
  page: () => ComponentType;
  params?: () => Record<string, string>;
  /** The read that brings the stored value, answering with `value` in place of the demo's. */
  read: string;
  stored: (value: string) => (real: () => Promise<never>) => Promise<unknown>;
};
/** The demo's own answer with `value` in it. */
const changed =
  (change: (value: string) => object) =>
  (value: string) =>
  async (real: () => Promise<never>) => ({ ...((await real()) as object), ...change(value) });

const forms: [string, Form][] = [
  [
    "Edit household",
    { page: () => EditHousehold, read: "ownHousehold", stored: changed((value) => ({ address_line1: value })) },
  ],
  [
    "Edit event",
    {
      page: () => () => <EventFormScreen groupId={world.groups[0].groupId} eventId={eventId} />,
      read: "eventForEdit",
      stored: changed((value) => ({ title: value })),
    },
  ],
  [
    "Edit an event's item",
    {
      page: () => () => <ItemForm eventId={eventId} date="2099-03-04" ask={{ form: "item", itemId: "i1", signUpId: null }} />,
      read: "eventItems",
      stored: (value) => async () => ({
        can_change: true,
        is_host: true,
        members_add_items: true,
        repeats: false,
        household: null,
        signups: [],
        items: [{ id: "i1", name: value, needed: 1, taken: 0, every_date: false, is_mine: true, can_edit: true }],
      }),
    },
  ],
  ["Edit a team's About", { page: () => TeamAboutForm, params: () => ({ teamId }), read: "teamReading", stored: changed((value) => ({ about: { text: value } })) }],
  [
    "Edit title",
    {
      page: () => TeamItemForm,
      params: () => ({ teamId, kind: "title", itemId: "i1" }),
      read: "teamReading",
      stored: (value) => async () => ({ about: { text: null }, items: [{ id: "i1", kind: "link", title: value, url: "https://a.test" }] }),
    },
  ],
];

const fields = () => screen.queryAllByDisplayValue(/./).map((field) => field.props.value as string);
const loading = () => screen.queryAllByLabelText(/^Loading/).length > 0;
async function settle() {
  for (let i = 0; i < 20 && loading(); i += 1) await act(async () => {});
}

describe.each(forms)("%s", (_name, form) => {
  let Page: ComponentType;
  beforeEach(async () => {
    Page = form.page();
    world.params = form.params?.() ?? {};
    world.reads[form.read] = form.stored(OLD);
    await show(Page);
    await settle();
    expect(fields()).toContain(OLD);
  });

  it("waits for what is stored now at the next opening, and never shows the old value", async () => {
    await screen.unmount();
    world.stalled = true;
    await show(Page);
    expect(loading()).toBe(true);
    expect(fields()).toEqual([]);
    await screen.unmount();

    world.stalled = false;
    world.reads[form.read] = form.stored(NEW);
    await show(Page);
    await settle();
    expect(fields()).toContain(NEW);
    expect(fields()).not.toContain(OLD);
  });

  it("says it couldn't read, and offers to try again, with no old value", async () => {
    await screen.unmount();
    world.reads[form.read] = async () => {
      throw new Error("offline");
    };
    await show(Page);
    await settle();
    expect(fields()).not.toContain(OLD);
    expect(screen.queryByText("Save")).toBeNull();
    world.reads[form.read] = form.stored(NEW);
    await fireEvent.press(screen.getByText("Try again"));
    await settle();
    expect(fields()).toContain(NEW);
  });

  it("keeps what was typed when the app or the page comes back, and when the member is read again", async () => {
    const TYPED = "What is being typed";
    await fireEvent.changeText(screen.getByDisplayValue(OLD), TYPED);
    world.reads[form.read] = form.stored(NEW);
    await leaveAndComeBack(Page);
    expect(fields()).toContain(TYPED);
    expect(fields()).not.toContain(NEW);
  });
});

/** What a person sees when they leave the app or the page and come back, with the member read again. */
async function leaveAndComeBack(Page: ComponentType) {
  await act(async () => {
    for (const [event, listener] of appState.mock.calls) if (event === "change") for (const state of ["background", "active"] as const) listener(state);
  });
  await act(async () => world.focus.forEach((effect) => effect()));
  world.viewer = { ...world.viewer };
  world.groups = world.groups.map((group) => ({ ...group }));
  await screen.rerender(inGroup(Page));
  await settle();
}

type Adding = {
  page: () => ComponentType;
  read: string;
  /** The label of a field the person types in, or null where they pick from the choices. */
  field: string | null;
  /** What the read answers before and after another person's change, and what the page shows for each. */
  before: [answer: (real: () => Promise<never>) => Promise<unknown>, shows: string];
  after: [answer: (real: () => Promise<never>) => Promise<unknown>, shows: string];
};
const part =
  (change: object) =>
  async (real: () => Promise<never>) => ({ ...((await real()) as object), ...change });
const personNamed = (name: string) => async () => [{ id: "p1", name, firstName: name, photo: null, deleted: false }];

const hostedEvent = (title: string) => async (real: () => Promise<never>) => {
  const detail = (await real()) as { event: object };
  return { ...detail, event: { ...detail.event, title }, access: { canEdit: true, canDelete: true } };
};

const adding: [string, Adding][] = [
  [
    "Share a request",
    {
      page: () => PrayerForm,
      read: "prayerTeam",
      field: "Request",
      before: [async () => ({ id: "t1", name: "Care Team" }), "Care Team"],
      after: [async () => ({ id: "t1", name: "Prayer Team" }), "Prayer Team"],
    },
  ],
  [
    "Email the team",
    {
      page: () => EmailTeamForm,
      read: "servingTeam",
      field: "Add a personal note",
      before: [part({ today: "2026-11-04", dates: ["2026-11-08"], signups: [] }), "• Sun, Nov 8"],
      after: [part({ today: "2026-11-04", dates: ["2026-11-15"], signups: [] }), "• Sun, Nov 15"],
    },
  ],
  ["New message", { page: () => NewMessage, read: "messageablePeople", field: null, before: [personNamed("Ann Lee"), "Ann Lee"], after: [personNamed("Bo Reyes"), "Bo Reyes"] }],
  [
    "Add event",
    {
      page: () => () => <EventFormScreen groupId={world.groups[0].groupId} />,
      read: "eventFormSettings",
      field: "Title",
      before: [async () => ({ sharing: null, reminders: { enabled: false, days: 1 } }), "Event reminders are off for this group."],
      after: [part({}), "Send a reminder"],
    },
  ],
  [
    "Send a message",
    {
      page: () => () => <SendMessageForm groupId={world.groups[0].groupId} eventId={eventId} occurrence={null} />,
      read: "event",
      field: MESSAGE_LABEL,
      before: [hostedEvent("Potluck"), formTitle("Potluck")],
      after: [hostedEvent("Picnic"), formTitle("Picnic")],
    },
  ],
];

describe.each(adding)("%s", (_name, { page, read, field, before, after }) => {
  it("keeps what was typed or picked when the app or the page comes back, and when the member is read again", async () => {
    const Page = page();
    world.params = { teamId };
    world.reads[read] = before[0];
    await show(Page);
    await settle();
    const picked = () => screen.getByLabelText(before[1]).props.accessibilityState.selected;
    if (field) await fireEvent.changeText(screen.getByLabelText(field), "What is being typed");
    else await fireEvent.press(screen.getByLabelText(before[1]));
    world.reads[read] = after[0];
    await leaveAndComeBack(Page);
    if (field) expect(fields()).toContain("What is being typed");
    else expect(picked()).toBe(true);
  });

  it("shows the choices as they are now at each opening, and an error with no old choice when it can't", async () => {
    const Page = page();
    world.params = { teamId };
    world.reads[read] = before[0];
    await show(Page);
    await settle();
    expect(screen.getByText(before[1])).toBeTruthy();
    await screen.unmount();

    world.stalled = true;
    await show(Page);
    expect(loading()).toBe(true);
    expect(screen.queryByText(before[1])).toBeNull();
    await screen.unmount();

    world.stalled = false;
    world.reads[read] = async () => {
      throw new Error("offline");
    };
    await show(Page);
    await settle();
    expect(screen.queryByText(before[1])).toBeNull();
    world.reads[read] = after[0];
    await fireEvent.press(screen.getByText("Try again"));
    await settle();
    expect(screen.getByText(after[1])).toBeTruthy();
    expect(screen.queryByText(before[1])).toBeNull();
  });
});
