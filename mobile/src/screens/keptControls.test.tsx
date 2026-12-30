import { act, fireEvent, screen } from "@testing-library/react-native";
import { ActionSheetIOS } from "react-native";

import HouseholdEntry from "@/app/(member)/g/[groupId]/directory/household/[householdId]";
import PersonScreen from "@/app/(member)/g/[groupId]/directory/person/[personId]";
import PrayerRequest from "@/app/(member)/g/[groupId]/group/prayer/[requestId]";
import ConversationScreen from "@/app/(member)/g/[groupId]/messages/[conversationId]/index";
import ReportMessageScreen from "@/app/(member)/g/[groupId]/messages/[conversationId]/report";
import DeleteAccount from "@/app/(member)/profile/delete-account";
import type { DirectoryRead, PrayerBoard } from "@/data/types";
import type { ServingTeamsAdminRead } from "@/data/servingBackend";
import { DEMO_CONVERSATIONS } from "@/demo/messages";
import { DEMO_GROUPS } from "@/demo/seedPeople";
import { DEMO_SUPPER } from "@/demo/supperClub";
import { backend } from "@/services";

import { DeleteAccountReview } from "./churchAdmin/DeleteAccountReview";
import { TeamMembers } from "./serving/TeamMembers";
import { TeamsAdmin } from "./serving/TeamsAdmin";
import { supperSession } from "./supperClub/supperSession";
import { TablesScreen } from "./supperClub/leader/TablesScreen";
import { tablesSetup } from "./supperClub/leader/tablesView";
import { show, signIn, world } from "./testPages";

jest.mock("expo-router", () => jest.requireActual("./testPages").routerMock());
jest.mock("expo-router/react-navigation", () => ({ useHeaderHeight: () => 0 }));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock("expo-contacts", () => ({}));
jest.mock("expo-blur", () => ({ BlurView: () => null }));
jest.mock("expo-crypto", () => ({ getRandomValues: (a: Uint32Array) => a.fill(7) }));
jest.mock("@/ui/Avatar", () => ({ Avatar: () => null, HouseholdPhoto: () => null }));
jest.mock("@/ui/Icon", () => ({ Icon: () => null, useToolbarIcon: () => () => undefined, toolbarIcon: () => undefined }));
jest.mock("@/data/photoLinks", () => ({ usePhotoLinkState: () => null, usePhotoLink: () => null }));
jest.mock("@/auth/signOutHere", () => ({ signOutHere: jest.fn(async () => undefined) }));
jest.mock("@/ui/reactions/reactionUsage", () => ({ reactionUsage: { forget: jest.fn(async () => undefined) } }));
jest.mock("@/member/MemberContext", () => jest.requireActual("./testPages").memberMock());
jest.mock("@/services", () => jest.requireActual("./testPages").servicesMock());

const HENRY = "a0000000-0000-0000-0000-000000000101";

beforeEach(() => signIn(backend));

const loading = (label: string | RegExp = /^Loading/) => screen.queryAllByLabelText(label).length > 0;
async function settle() {
  for (let i = 0; i < 20 && loading(); i += 1) await act(async () => {});
  await act(async () => {});
}

/** Holds the next answers of `name`, to land or fail by hand. */
function holdRead(name: string) {
  const asked: { land: (value: unknown) => void; fail: () => void }[] = [];
  world.reads[name] = () =>
    new Promise((land, fail) => {
      asked.push({ land, fail: () => fail(new Error("offline")) });
    });
  return {
    count: () => asked.length,
    land: (value: unknown) => act(async () => asked.at(-1)!.land(value)),
    fail: () => act(async () => asked.at(-1)!.fail()),
  };
}
const disabled = (testID: string) => screen.getByTestId(testID).props.accessibilityState?.disabled === true;
const comeBack = () => act(async () => world.focus.forEach((effect) => effect()));

describe("Supper club Tables, where each change stores every table", () => {
  const Tables = () => <TablesScreen rotationId={DEMO_SUPPER.rotationA} />;
  const group = () => world.groups.find((g) => g.groupId === DEMO_GROUPS[0].id)!;
  /** The published tables with two parties waiting for a seat. */
  async function stored() {
    const read = await backend.supperTables(world.viewer, group(), DEMO_SUPPER.rotationA);
    const setup = tablesSetup({ ...read, rotation: read.rotation!, data: read.data!, draft: null }, world.viewer.timeZone, new Date());
    const draft = structuredClone(setup.initialDraft!);
    draft.tables.reduce((most, t) => (t.partyIds.length > most.partyIds.length ? t : most)).partyIds.pop();
    return { ...read, draft };
  }
  let read: Awaited<ReturnType<typeof stored>>;
  const waiting = () => screen.queryAllByTestId(/^seat-/);
  const seatFirst = () => {
    jest.spyOn(ActionSheetIOS, "showActionSheetWithOptions").mockImplementationOnce((_options, callback) => callback(0));
    return fireEvent.press(waiting()[0]);
  };

  beforeEach(async () => {
    supperSession.say(null);
    world.groups = [group()];
    delete world.reads.supperTables;
    read = await stored();
    world.reads.supperTables = async () => read;
    world.reads.supperDraftSave = async () => ({ ok: true });
  });

  it("shows them at once when opened again, with every control off until the read lands", async () => {
    await show(Tables);
    await settle();
    expect(disabled("tables-shuffle")).toBe(false);
    await screen.unmount();

    const held = holdRead("supperTables");
    await show(Tables);
    expect(loading()).toBe(false);
    expect(disabled("tables-shuffle")).toBe(true);
    expect(disabled("tables-publish")).toBe(true);
    expect(waiting().every((seat) => seat.props.accessibilityState?.disabled)).toBe(true);
    await held.land(read);
    expect(disabled("tables-shuffle")).toBe(false);
    expect(waiting().some((seat) => seat.props.accessibilityState?.disabled)).toBe(false);
  });

  it("keeps the controls off and offers to try again when that read fails", async () => {
    await show(Tables);
    await settle();
    await screen.unmount();
    const held = holdRead("supperTables");
    await show(Tables);
    await held.fail();
    expect(screen.getByText("Couldn’t load the tables.")).toBeTruthy();
    expect(disabled("tables-shuffle")).toBe(true);
    await fireEvent.press(screen.getByText("Try again"));
    expect(disabled("tables-shuffle")).toBe(true);
    await held.land(read);
    expect(screen.queryByText("Couldn’t load the tables.")).toBeNull();
    expect(disabled("tables-shuffle")).toBe(false);
  });

  it("holds the controls on a return too, and takes up what another leader stored meanwhile", async () => {
    await show(Tables);
    await settle();
    const seats = waiting().length;
    await seatFirst();
    await settle();
    expect(waiting()).toHaveLength(seats - 1);

    const held = holdRead("supperTables");
    await comeBack();
    expect(disabled("tables-shuffle")).toBe(true);
    // Before the read lands the change saved here still shows.
    expect(waiting()).toHaveLength(seats - 1);
    await held.land(read);
    expect(disabled("tables-shuffle")).toBe(false);
    expect(waiting()).toHaveLength(seats);
  });

  it("keeps the controls off when a return's read fails, until another one lands", async () => {
    await show(Tables);
    await settle();
    expect(disabled("tables-shuffle")).toBe(false);
    const held = holdRead("supperTables");
    await comeBack();
    await held.fail();
    expect(screen.getByText("Couldn’t load the tables.")).toBeTruthy();
    expect(disabled("tables-shuffle")).toBe(true);
    expect(waiting().every((seat) => seat.props.accessibilityState?.disabled)).toBe(true);
    await fireEvent.press(screen.getByText("Try again"));
    await held.land(read);
    expect(screen.queryByText("Couldn’t load the tables.")).toBeNull();
    expect(disabled("tables-shuffle")).toBe(false);
  });

  it("never takes up a read that began before the last change was saved", async () => {
    await show(Tables);
    await settle();
    const seats = waiting().length;
    let saved: (result: { ok: true }) => void = () => {};
    world.reads.supperDraftSave = () => new Promise((resolve) => (saved = resolve));
    await seatFirst();
    const held = holdRead("supperTables");
    // Something else on the page asks for the tables while the save is on its way.
    await act(async () => supperSession.wrote({ kind: "success", text: "Supper moved." }));
    const asked = held.count();
    await held.land(read);
    expect(waiting()).toHaveLength(seats - 1);
    await act(async () => saved({ ok: true }));
    expect(waiting()).toHaveLength(seats - 1);

    await act(async () => supperSession.wrote({ kind: "success", text: "Supper moved." }));
    await seatFirst();
    await act(async () => saved({ ok: true }));
    // The read under way began before this save, so another takes its place.
    expect(held.count()).toBe(asked + 2);
    expect(waiting()).toHaveLength(seats - 2);
  });

  it("refuses a choice made from a menu opened over tables that have changed since", async () => {
    await show(Tables);
    await settle();
    const seats = waiting().length;
    await seatFirst();
    await settle();
    let answer: (index: number) => void = () => {};
    jest.spyOn(ActionSheetIOS, "showActionSheetWithOptions").mockImplementationOnce((_options, callback) => void (answer = callback));
    await fireEvent.press(waiting()[0]);
    world.reads.supperTables = async () => read;
    await act(async () => supperSession.wrote({ kind: "success", text: "Supper moved." }));
    expect(waiting()).toHaveLength(seats);
    const save = jest.fn(async () => ({ ok: true }));
    world.reads.supperDraftSave = save;
    await act(async () => answer(0));
    expect(save).not.toHaveBeenCalled();
    expect(screen.getByText("The tables changed. Check them and try again.")).toBeTruthy();
  });
});

describe("the serving emails setting, changed with Save", () => {
  const SWITCH = "Let people respond from the email without signing in";
  const answer = (linkMode: ServingTeamsAdminRead["linkMode"]) => async (real: () => Promise<never>) => ({
    ...((await real()) as ServingTeamsAdminRead),
    linkMode,
  });
  const setting = () => screen.queryByRole("switch", { name: new RegExp(`^${SWITCH}`) });

  beforeEach(async () => {
    world.reads.servingTeamsAdmin = answer("signed");
    await show(TeamsAdmin);
    await settle();
    expect(setting()!.props.value).toBe(true);
    await screen.unmount();
  });

  it("waits for the value saved now while the teams show at once", async () => {
    const read = await backend.servingTeamsAdmin(world.viewer, world.groups[0]);
    const held = holdRead("servingTeamsAdmin");
    await show(TeamsAdmin);
    expect(screen.getAllByText(read.teams[0].name).length).toBeGreaterThan(0);
    expect(loading("Loading the serving email setting")).toBe(true);
    expect(setting()).toBeNull();
    await held.land({ ...read, linkMode: "login" });
    expect(setting()!.props.value).toBe(false);
  });

  it("offers to try again, with no switch, when it can't be read", async () => {
    const held = holdRead("servingTeamsAdmin");
    await show(TeamsAdmin);
    await held.fail();
    expect(screen.getByText("Couldn’t load the serving email setting.")).toBeTruthy();
    expect(screen.getByText("Try again")).toBeTruthy();
    expect(setting()).toBeNull();
  });
});

describe("a review before an account is deleted", () => {
  const Review = () => <DeleteAccountReview memberId={HENRY} noAccount={false} />;
  it.each([
    ["Delete my account", () => DeleteAccount, "deletionReview", "delete-account-confirm", () => backend.deletionReview()],
    ["a church admin's delete", () => Review, "memberDeletionReview", "delete-member-confirm", () => backend.memberDeletionReview(HENRY)],
  ])("%s shows its lists at once, with Delete off until they are the ones that hold now", async (_name, page, name, button, read) => {
    // Someone other than the only church admin, whose own account can be deleted.
    if (name === "deletionReview") await signIn(backend, "henry.mockingham@example.test");
    const Page = page();
    const review = await read();
    await show(Page);
    await settle();
    expect(disabled(button)).toBe(false);
    await screen.unmount();

    const held = holdRead(name);
    await show(Page);
    expect(screen.getByText("What goes")).toBeTruthy();
    expect(disabled(button)).toBe(true);
    await held.land(review);
    expect(disabled(button)).toBe(false);
  });

  it.each([
    ["Delete my account", () => DeleteAccount, "deletionReview", "delete-account-confirm", () => backend.deletionReview()],
    ["a church admin's delete", () => Review, "memberDeletionReview", "delete-member-confirm", () => backend.memberDeletionReview(HENRY)],
  ])("%s keeps Delete off when a return's read fails, until another one lands", async (_name, page, name, button, read) => {
    if (name === "deletionReview") await signIn(backend, "henry.mockingham@example.test");
    const Page = page();
    const review = await read();
    await show(Page);
    await settle();
    const held = holdRead(name);
    await comeBack();
    await held.fail();
    expect(screen.getByText("What goes")).toBeTruthy();
    expect(disabled(button)).toBe(true);
    await fireEvent.press(screen.getByText("Try again"));
    expect(disabled(button)).toBe(true);
    await held.land(review);
    expect(disabled(button)).toBe(false);
  });

  it("signs nobody out over an answer kept from an earlier opening", async () => {
    const { signOutHere } = jest.requireMock("@/auth/signOutHere") as { signOutHere: jest.Mock };
    const { Alert } = jest.requireActual("react-native");
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    world.reads.deletionReview = async () => ({ kind: "gone", deleted: true, message: "Your account is already deleted." });
    await show(DeleteAccount);
    await settle();
    expect(alert).toHaveBeenCalledTimes(1);
    await screen.unmount();
    holdRead("deletionReview");
    await show(DeleteAccount);
    expect(alert).toHaveBeenCalledTimes(1);
    expect(signOutHere).not.toHaveBeenCalled();
    alert.mockRestore();
  });
});

it("reads the conversation again before a message in it is reported", async () => {
  const conversation = await backend.openConversation(world.viewer, DEMO_CONVERSATIONS.direct);
  const message = conversation.get().messages.find((m) => !m.mine)!.id;
  conversation.close();
  world.params = { conversationId: DEMO_CONVERSATIONS.direct, message };
  await show(ConversationScreen);
  await settle();
  await screen.unmount();
  world.stalled = true;
  await show(ConversationScreen);
  expect(loading()).toBe(false);
  await screen.unmount();
  await show(ReportMessageScreen);
  expect(loading("Loading the message")).toBe(true);
});

describe("one thing found in a longer kept read, added since that read", () => {
  const without = (key: string, id: () => string) => async (real: () => Promise<never>) => {
    const all = (await real()) as Record<string, { id: string }[]>;
    return { ...all, [key]: all[key].filter((one) => one.id !== id()) };
  };
  let id = "";
  const cases: [string, () => () => React.ReactNode, string, string, string, () => Promise<unknown>, (read: never) => string, string, RegExp][] = [
    [
      "a prayer request", () => PrayerRequest, "requestId", "prayerBoard", "requests",
      () => backend.prayerBoard(world.viewer, world.groups[0].groupId), (read: PrayerBoard) => read.requests[0].id,
      "Loading the request", /isn’t available/,
    ],
    [
      "a person", () => PersonScreen, "personId", "directory", "people",
      () => backend.directory(world.viewer, world.groups.map((g) => g.groupId)), (read: DirectoryRead) => read.people[0].id,
      "Loading their details", /isn’t in the group’s directory/,
    ],
    [
      "a household", () => HouseholdEntry, "householdId", "directory", "households",
      () => backend.directory(world.viewer, world.groups.map((g) => g.groupId)), (read: DirectoryRead) => read.households[0].id,
      "Loading the household", /isn’t in the group’s directory/,
    ],
    [
      "a team", () => TeamMembers, "teamId", "servingTeamsAdmin", "teams",
      () => backend.servingTeamsAdmin(world.viewer, world.groups[0]), (read: ServingTeamsAdminRead) => read.teams[0].id,
      "Loading members", /was deleted/,
    ],
  ];

  it.each(cases)("%s is loading, not missing, until this opening has read", async (_name, page, param, name, key, read, first, label, missing) => {
    const Page = page();
    const all = await read();
    id = first(all as never);
    world.params = { [param]: id };
    world.reads[name] = without(key, () => id);
    await show(Page);
    await settle();
    expect(screen.getByText(missing)).toBeTruthy();
    await screen.unmount();

    let held = holdRead(name);
    await show(Page);
    expect(screen.queryByText(missing)).toBeNull();
    expect(loading(label)).toBe(true);
    await held.fail();
    expect(screen.queryByText(missing)).toBeNull();
    held = holdRead(name);
    await fireEvent.press(screen.getByText("Try again"));
    await held.land(all);
    expect(screen.queryByText(missing)).toBeNull();
    expect(screen.queryByText("Try again")).toBeNull();
  });
});
