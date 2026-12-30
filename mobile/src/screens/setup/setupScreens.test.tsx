import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { useState } from "react";
import { ActionSheetIOS, Alert, Pressable, Text, type AlertButton } from "react-native";

import Gender from "@/app/(member)/setup/gender";
import Household from "@/app/(member)/setup/household";
import Work from "@/app/(member)/setup/work";
import type { OwnProfile, Viewer } from "@/data/types";
import { EMPTY_PERSON } from "@/screens/setupForm";
import { backend } from "@/services";

import { SetupProvider, useSetup, type SetupStart } from "./SetupContext";

const mockPush = jest.fn();
const mockReload = jest.fn();

let mockScreenOptions: { gestureEnabled?: boolean; headerBackVisible?: boolean } = {};

jest.mock("expo-router", () => ({
  Stack: {
    Screen: ({ options }: { options: typeof mockScreenOptions }) => {
      mockScreenOptions = options;
      return null;
    },
  },
  useRouter: () => ({ push: mockPush, back: jest.fn() }),
  // Mounted counts as focused: a test leaves a step by unmounting it.
  useFocusEffect: (effect: () => void | (() => void)) => jest.requireActual("react").useEffect(effect, [effect]),
}));
jest.mock("expo-symbols", () => ({ SymbolView: () => null }));
// The native module's stand-in answers every call with one fixed value.
jest.mock("expo-crypto", () => ({ randomUUID: () => jest.requireActual("node:crypto").randomUUID() }));
jest.mock("@/member/MemberContext", () => ({ useMember: () => ({ reload: mockReload }) }));
jest.mock("@/services", () => ({
  backend: { findHouseholds: jest.fn(), addOwnHousehold: jest.fn(), finishSetup: jest.fn(), joinMayBeStored: jest.fn() },
}));

const mocked = jest.mocked(backend);

const viewer: Viewer = {
  userId: "u1",
  orgId: "o1",
  role: "member",
  setupCompleted: false,
  firstName: "Riley",
  preferredName: null,
  lastName: "Sampleton",
  suffix: null,
  timeZone: "America/Chicago",
  churchName: "Sample Organization",
};

const profile = (familyId: string | null, relationship: OwnProfile["relationship"] = "primary") =>
  ({
    id: "u1",
    first_name: "Riley",
    last_name: "sampleton",
    preferred_name: null,
    phone_mobile: null,
    phone_home: null,
    phone_work: null,
    birth_month: null,
    birth_day: null,
    birth_year: null,
    occupation: null,
    employer: null,
    family_id: familyId,
    relationship,
    hide_email: false,
    is_unlisted: false,
    gender: null,
    avatar_url: null,
  }) as OwnProfile;

const start = (familyId: string | null, householdName: string | null = null): SetupStart => ({
  viewer,
  profile: profile(familyId),
  email: "riley.sampleton@example.test",
  householdName,
  records: null,
});

const MATCH = { id: "h1", family_name: "Sampleton Family", members: [{ id: "ava", name: "Ava Sampleton", relationship: "primary", can_link: true, in_family: false }] };

beforeEach(() => {
  jest.clearAllMocks();
  jest.restoreAllMocks();
  mocked.joinMayBeStored.mockResolvedValue(true);
});

/** Opens the relationship menu and picks this label; returns the menu's labels. */
async function chooseRelationship(label: string) {
  let labels: string[] = [];
  jest.spyOn(ActionSheetIOS, "showActionSheetWithOptions").mockImplementation(({ options }, pick) => {
    labels = options;
    pick(options.indexOf(label));
  });
  await fireEvent.press(screen.getByTestId("relationship-choice"));
  return labels;
}

describe("Gender step", () => {
  it("says how gender shows in the directory, in the step's intro and the notice under it", async () => {
    await render(
      <SetupProvider start={start(null)}>
        <Gender />
      </SetupProvider>,
    );
    expect(
      screen.getByText("Lets people filter the directory by Male or Female. If a household or a Family section lists you as a child, your entry says Son or Daughter."),
    ).toBeTruthy();
    expect(screen.getByText(/Gender shows there only as Son or Daughter, for someone listed as a child in a household or under Family\./)).toBeTruthy();
  });
});

describe("Household step", () => {
  it("won't continue until a household is found or added", async () => {
    await render(
      <SetupProvider start={start(null)}>
        <Household />
      </SetupProvider>,
    );
    expect(screen.getByText("We’ll look for a household under your last name, Sampleton.")).toBeTruthy();
    await fireEvent.press(screen.getByText("Continue"));
    expect(screen.getByText("Find your household, or add a new one.")).toBeTruthy();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("finds the member's household by last name, joins it and continues", async () => {
    mocked.findHouseholds.mockResolvedValue({ ok: true, matches: [MATCH] });
    await render(
      <SetupProvider start={start(null)}>
        <Household />
      </SetupProvider>,
    );
    await fireEvent.press(screen.getByText("Find my household"));
    expect(mocked.findHouseholds).toHaveBeenCalledWith("Sampleton");
    expect(await screen.findByText("Is one of these your household?")).toBeTruthy();
    expect(screen.getByText("Ava Sampleton")).toBeTruthy();
    await fireEvent.press(screen.getByText("Join this household"));
    await chooseRelationship("Spouse");
    expect(screen.getByText("People in your household")).toBeTruthy();
    await fireEvent.press(screen.getByText("Continue"));
    expect(mockPush).toHaveBeenCalledWith("/setup/work");
    // Joining writes nothing until Finish setup.
    expect(mocked.addOwnHousehold).not.toHaveBeenCalled();
  });

  it("adds a household named for the last name when none is found", async () => {
    mocked.findHouseholds.mockResolvedValue({ ok: true, matches: [] });
    mocked.addOwnHousehold.mockResolvedValue({ ok: true, id: "h2" });
    await render(
      <SetupProvider start={start(null)}>
        <Household />
      </SetupProvider>,
    );
    await fireEvent.press(screen.getByText("Find my household"));
    expect(
      await screen.findByText("No household was found under Sampleton. Add one, and you can add the people you live with next."),
    ).toBeTruthy();
    await fireEvent.press(screen.getByText("Add household"));
    expect(mocked.addOwnHousehold).toHaveBeenCalledWith("Sampleton Family");
    expect(await screen.findByText("Household added.")).toBeTruthy();
    expect(screen.getByText("Sampleton Family")).toBeTruthy();
  });

  it("searches again after the last name changes", async () => {
    mocked.findHouseholds.mockResolvedValue({ ok: true, matches: [MATCH] });
    const Rename = () => {
      const { change } = useSetup();
      return (
        <Pressable onPress={() => change({ last_name: "Jones" })}>
          <Text>Rename</Text>
        </Pressable>
      );
    };
    await render(
      <SetupProvider start={start(null)}>
        <Household />
        <Rename />
      </SetupProvider>,
    );
    await fireEvent.press(screen.getByText("Find my household"));
    expect(await screen.findByText("Is one of these your household?")).toBeTruthy();
    await fireEvent.press(screen.getByText("Rename"));
    expect(screen.getByText("We’ll look for a household under your last name, Jones.")).toBeTruthy();
    expect(screen.queryByText("Join this household")).toBeNull();
  });

  it("drops a search that answers after the last name changed", async () => {
    let answer: (result: { ok: true; matches: (typeof MATCH)[] }) => void = () => {};
    mocked.findHouseholds.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    let rename = () => {};
    const Rename = () => {
      const { change } = useSetup();
      rename = () => change({ last_name: "Jones" });
      return null;
    };
    await render(
      <SetupProvider start={start(null)}>
        <Household />
        <Rename />
      </SetupProvider>,
    );
    // The press settles only once the search answers.
    const searching = fireEvent.press(screen.getByText("Find my household"));
    await waitFor(() => expect(mocked.findHouseholds).toHaveBeenCalled());
    await act(async () => rename());
    answer({ ok: true, matches: [MATCH] });
    await searching;
    expect(screen.getByText("We’ll look for a household under your last name, Jones.")).toBeTruthy();
    expect(screen.queryByText("Join this household")).toBeNull();
  });

  it("shows why a search failed and lets the member try again", async () => {
    mocked.findHouseholds.mockResolvedValue({ ok: false, message: "Couldn't search for your household. Try again." });
    await render(
      <SetupProvider start={start(null)}>
        <Household />
      </SetupProvider>,
    );
    await fireEvent.press(screen.getByText("Find my household"));
    expect(await screen.findByText("Couldn't search for your household. Try again.")).toBeTruthy();
    expect(screen.getByText("Find my household")).toBeTruthy();
  });

  it("opens on the household a member who left part-way is already in", async () => {
    await render(
      <SetupProvider start={start("h2", "Sampleton Family")}>
        <Household />
      </SetupProvider>,
    );
    expect(screen.getByText("Sampleton Family")).toBeTruthy();
    expect(screen.getByText("You’re in this household.")).toBeTruthy();
    expect(screen.queryByText("Find my household")).toBeNull();
    expect(screen.getByText("People in your household")).toBeTruthy();
  });

  it.each(["child", "parent", "sibling", "other"] as const)("offers a %s placed in a household nobody to add", async (relationship) => {
    await render(
      <SetupProvider start={{ ...start("h2", "Sampleton Family"), profile: profile("h2", relationship) }}>
        <Household />
      </SetupProvider>,
    );
    expect(screen.getByText("You’re in this household.")).toBeTruthy();
    expect(screen.queryByTestId("relationship-choice")).toBeNull();
    expect(screen.queryByText("People in your household")).toBeNull();
    expect(screen.queryByText("Add spouse")).toBeNull();
    await fireEvent.press(screen.getByText("Continue"));
    expect(mockPush).toHaveBeenCalledWith("/setup/work");
  });

  it("lets whoever adds a household list people, whatever relationship an earlier one left", async () => {
    mocked.findHouseholds.mockResolvedValue({ ok: true, matches: [] });
    mocked.addOwnHousehold.mockResolvedValue({ ok: true, id: "h2" });
    await render(
      <SetupProvider start={{ ...start(null), profile: profile(null, "child") }}>
        <Household />
      </SetupProvider>,
    );
    await fireEvent.press(screen.getByText("Find my household"));
    await fireEvent.press(await screen.findByText("Add household"));
    expect(await screen.findByText("People in your household")).toBeTruthy();
  });
});

describe("the family question", () => {
  const found = {
    ...MATCH,
    members: [
      ...MATCH.members,
      { id: "noah", name: "Noah Sampleton", relationship: "spouse", can_link: true, in_family: false },
      { id: "pip", name: "Pip Sampleton", relationship: "child", can_link: true, in_family: false },
    ],
  };
  const QUESTION = "Are you related to anyone here?";
  const chosen = (id: string, side: string) => screen.getByTestId(`family-choice-${id}-${side}`).props.accessibilityState.selected as boolean;

  async function addOwn(matches = [found]) {
    mocked.findHouseholds.mockResolvedValue({ ok: true, matches });
    mocked.addOwnHousehold.mockResolvedValue({ ok: true, id: "h2" });
    const shown = await render(
      <SetupProvider start={start(null)}>
        <Household />
        <Work />
      </SetupProvider>,
    );
    await fireEvent.press(screen.getByText("Find my household"));
    await fireEvent.press(await screen.findByText(matches.length ? "I have my own household" : "Add household"));
    await screen.findByText("Household added.");
    return shown;
  }

  it("shows once the member adds their own household, about the Primary and Spouse only", async () => {
    mocked.findHouseholds.mockResolvedValue({ ok: true, matches: [found] });
    const before = await render(
      <SetupProvider start={start(null)}>
        <Household />
      </SetupProvider>,
    );
    await fireEvent.press(screen.getByText("Find my household"));
    await screen.findByText("Is one of these your household?");
    expect(screen.queryByText(QUESTION)).toBeNull();
    await before.unmount();

    await addOwn();
    expect(screen.getByText(QUESTION)).toBeTruthy();
    expect(screen.getByLabelText("Ava Sampleton, My parent")).toBeTruthy();
    expect(screen.getByLabelText("Noah Sampleton, My child")).toBeTruthy();
    expect(screen.queryByTestId("family-choice-pip-parent")).toBeNull();
  });

  it("isn't asked of someone who joined a household, or where none was found", async () => {
    mocked.findHouseholds.mockResolvedValue({ ok: true, matches: [found] });
    const joined = await render(
      <SetupProvider start={start(null)}>
        <Household />
      </SetupProvider>,
    );
    await fireEvent.press(screen.getByText("Find my household"));
    await fireEvent.press(await screen.findByText("Join this household"));
    expect(screen.queryByText(QUESTION)).toBeNull();
    await joined.unmount();
    await addOwn([]);
    expect(screen.queryByText(QUESTION)).toBeNull();
  });

  it("chooses with one tap, clears with a second, and says how they will show for a parent only", async () => {
    await addOwn();
    const line = () => screen.getByTestId("family-shows-as-h1", { includeHiddenElements: true }).props.accessibilityElementsHidden as boolean;
    expect(chosen("ava", "parent")).toBe(false);
    expect(line()).toBe(true);
    await fireEvent.press(screen.getByTestId("family-choice-ava-parent"));
    expect(chosen("ava", "parent")).toBe(true);
    expect(line()).toBe(false);
    expect(screen.getByText("You'll show as their child.")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("family-choice-ava-child"));
    expect([chosen("ava", "parent"), chosen("ava", "child")]).toEqual([false, true]);
    expect(line()).toBe(true);
    await fireEvent.press(screen.getByTestId("family-choice-ava-child"));
    expect(chosen("ava", "child")).toBe(false);
  });

  it("sends each choice with Finish setup, and the one line for what wasn't kept or sent", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    mocked.finishSetup.mockResolvedValue({ ok: true, birthdayKept: true, familyFailed: true });
    await addOwn();
    await fireEvent.press(screen.getByTestId("family-choice-ava-parent"));
    await fireEvent.press(screen.getByTestId("family-choice-noah-parent"));
    await fireEvent.press(screen.getByText("Finish setup"));
    expect(mocked.finishSetup.mock.calls[0][1].family).toEqual({
      lastName: "Sampleton",
      asks: [
        { personId: "ava", is: "parent" },
        { personId: "noah", is: "parent" },
      ],
    });
    expect(alert).toHaveBeenCalledTimes(1);
    expect(alert.mock.calls[0][1]).toMatch(/ Couldn't send your family request\. You can add family in My profile\.$/);
  });

  it("sends nothing when nobody is chosen", async () => {
    mocked.finishSetup.mockResolvedValue({ ok: true, birthdayKept: false, familyFailed: false });
    await addOwn();
    await fireEvent.press(screen.getByText("Finish setup"));
    expect(mocked.finishSetup.mock.calls[0][1].family?.asks).toEqual([]);
  });

  it("puts the short notice on this step", async () => {
    await addOwn();
    expect(screen.getByText("Everything you add here shows in the directory, except a birth year.")).toBeTruthy();
  });
});

describe("joining a household", () => {
  const Lister = () => {
    const { addPerson, people, setAnniversary, anniversary } = useSetup();
    return (
      <>
        <Pressable
          onPress={() => {
            addPerson({ ...EMPTY_PERSON, first_name: "Pip" }, "child");
            setAnniversary({ month: "6", day: "12", year: "" });
          }}
        >
          <Text>List Pip</Text>
        </Pressable>
        <Text>{`Listed ${people.length}, month ${anniversary.month || "none"}`}</Text>
      </>
    );
  };
  async function join() {
    mocked.findHouseholds.mockResolvedValue({ ok: true, matches: [MATCH] });
    await render(
      <SetupProvider start={start(null)}>
        <Household />
        <Lister />
        <Work />
      </SetupProvider>,
    );
    await fireEvent.press(screen.getByText("Find my household"));
    await fireEvent.press(await screen.findByText("Join this household"));
  }
  const alertAnswering = (label: string) =>
    jest.spyOn(Alert, "alert").mockImplementation((_title, _message, buttons?: AlertButton[]) => {
      buttons?.find((button) => button.text === label)?.onPress?.();
    });
  const detail = () => screen.getByTestId("relationship-choice").props.accessibilityLabel;

  it("asks how they are related, with nothing chosen, and won't continue without it", async () => {
    await join();
    expect(detail()).toBe("Relationship, Choose a relationship");
    expect(screen.getByText("Choose Child if you live with your parents, whatever your age.")).toBeTruthy();
    expect(screen.queryByText("You’re in this household.")).toBeNull();
    expect(screen.queryByText("People in your household")).toBeNull();
    await fireEvent.press(screen.getByText("Continue"));
    expect(screen.getByText("Choose your relationship.")).toBeTruthy();
    expect(mockPush).not.toHaveBeenCalled();
    expect(await chooseRelationship("Child")).toEqual(["Child", "Spouse", "Parent", "Sibling", "Other", "Cancel"]);
    expect(screen.queryByText("Choose your relationship.")).toBeNull();
    await fireEvent.press(screen.getByText("Continue"));
    expect(mockPush).toHaveBeenCalledWith("/setup/work");
  });

  it.each([
    ["Child", "child"],
    ["Spouse", "spouse"],
    ["Parent", "parent"],
    ["Sibling", "sibling"],
    ["Other", "other"],
  ])("stores %s with the household, and shows the people section only to a spouse", async (label, relationship) => {
    mocked.finishSetup.mockResolvedValue({ ok: true, birthdayKept: false, familyFailed: false });
    await join();
    await chooseRelationship(label);
    expect(!!screen.queryByText("People in your household")).toBe(relationship === "spouse");
    await fireEvent.press(screen.getByText("Finish setup"));
    expect(mocked.finishSetup.mock.calls[0][1].profile).toMatchObject({ family_id: "h1", relationship });
  });

  it("goes back to the list without another search, with the relationship cleared", async () => {
    await join();
    await chooseRelationship("Parent");
    await fireEvent.press(screen.getByText("Choose a different household"));
    expect(screen.getByText("Is one of these your household?")).toBeTruthy();
    expect(mocked.findHouseholds).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByText("Join this household"));
    expect(detail()).toBe("Relationship, Choose a relationship");
  });

  it("lets them make a household of their own instead, and sends no relationship for it", async () => {
    mocked.addOwnHousehold.mockResolvedValue({ ok: true, id: "h2" });
    mocked.finishSetup.mockResolvedValue({ ok: true, birthdayKept: false, familyFailed: false });
    await join();
    await fireEvent.press(screen.getByText("Choose a different household"));
    expect(screen.getByText("For a home of your own. You can add the people you live with next.")).toBeTruthy();
    await fireEvent.press(screen.getByText("I have my own household"));
    expect(mocked.addOwnHousehold).toHaveBeenCalledWith("Sampleton Family");
    expect(await screen.findByText("Household added.")).toBeTruthy();
    expect(screen.queryByTestId("relationship-choice")).toBeNull();
    await fireEvent.press(screen.getByText("Finish setup"));
    expect(mocked.finishSetup.mock.calls[0][1].profile).not.toHaveProperty("relationship");
  });

  it.each([
    ["the relationship changes", () => chooseRelationship("Child")],
    ["they choose a different household", () => fireEvent.press(screen.getByText("Choose a different household"))],
  ])("asks before clearing the people entered when %s", async (_name, change) => {
    await join();
    await chooseRelationship("Spouse");
    await fireEvent.press(screen.getByText("List Pip"));
    const alert = alertAnswering("Cancel");
    await change();
    expect(alert.mock.calls[0].slice(0, 2)).toEqual(["Remove the people you added?", "The people you entered here won't be saved."]);
    expect(alert.mock.calls[0][2]?.map((button) => button.text)).toEqual(["Cancel", "Remove them"]);
    expect(screen.getByText("Listed 1, month 6")).toBeTruthy();
    expect(detail()).toBe("Relationship, Spouse");
    alertAnswering("Remove them");
    await change();
    expect(screen.getByText("Listed 0, month none")).toBeTruthy();
    expect(screen.queryByText("People in your household")).toBeNull();
  });

  it("asks nothing when nobody was entered or the same relationship is chosen", async () => {
    const alert = jest.spyOn(Alert, "alert");
    await join();
    await chooseRelationship("Spouse");
    await chooseRelationship("Child");
    await chooseRelationship("Spouse");
    await fireEvent.press(screen.getByText("List Pip"));
    await chooseRelationship("Spouse");
    expect(alert).not.toHaveBeenCalled();
    expect(screen.getByText("Listed 1, month 6")).toBeTruthy();
  });

  it.each([false, true])("keeps a stored join as it is after a finish that failed (people stored: %s)", async (peopleSaved) => {
    mocked.finishSetup.mockResolvedValue({ ok: false, message: "Couldn't finish.", profileSaved: true, peopleSaved });
    await join();
    await chooseRelationship("Spouse");
    await fireEvent.press(screen.getByText("Finish setup"));
    expect(await screen.findByText("You’re in this household.")).toBeTruthy();
    expect(screen.queryByText("Choose a different household")).toBeNull();
    expect(screen.getByTestId("relationship-choice").props.accessibilityState).toMatchObject({ disabled: true });
  });

  it("saves nothing from Work for a joined household with no relationship", async () => {
    mocked.findHouseholds.mockResolvedValue({ ok: true, matches: [MATCH] });
    const Steps = () => {
      const [work, setWork] = useState(false);
      return (
        <>
          <Pressable onPress={() => setWork(true)}>
            <Text>Switch step</Text>
          </Pressable>
          {work ? <Work /> : <Household />}
        </>
      );
    };
    await render(
      <SetupProvider start={start(null)}>
        <Steps />
      </SetupProvider>,
    );
    await fireEvent.press(screen.getByText("Find my household"));
    await fireEvent.press(await screen.findByText("Join this household"));
    await fireEvent.press(screen.getByText("Switch step"));
    await fireEvent.press(screen.getByText("Finish setup"));
    expect(mocked.finishSetup).not.toHaveBeenCalled();
  });

  describe("after a finish whose answer never came", () => {
    const failure = { ok: false as const, message: "Couldn't finish.", peopleSaved: false };
    const held = () => screen.queryByText("Choose a different household") === null;
    /** Joins, then fails a finish that can't say whether the join was stored. */
    async function finishUnanswered() {
      mocked.findHouseholds.mockResolvedValue({ ok: true, matches: [MATCH] });
      const Steps = () => {
        const [work, setWork] = useState(false);
        return (
          <>
            <Pressable onPress={() => setWork(!work)}>
              <Text>Switch step</Text>
            </Pressable>
            {work ? <Work /> : <Household />}
            <Lister />
          </>
        );
      };
      await render(
        <SetupProvider start={start(null)}>
          <Steps />
        </SetupProvider>,
      );
      await fireEvent.press(screen.getByText("Find my household"));
      await fireEvent.press(await screen.findByText("Join this household"));
      await chooseRelationship("Spouse");
      await fireEvent.press(screen.getByText("List Pip"));
      await fireEvent.press(screen.getByText("Switch step"));
      mocked.finishSetup.mockResolvedValue({ ...failure, profileSaved: true });
      await fireEvent.press(screen.getByText("Finish setup"));
    }

    it("asks again on the Household step, and unlocks once the server says it wasn't stored", async () => {
      await finishUnanswered();
      expect(mocked.joinMayBeStored).not.toHaveBeenCalled();
      await fireEvent.press(screen.getByText("Switch step"));
      expect(mocked.joinMayBeStored).toHaveBeenCalledWith(viewer, "h1");
      expect(held()).toBe(true);
      await fireEvent.press(screen.getByText("Switch step"));
      mocked.joinMayBeStored.mockResolvedValue(false);
      await fireEvent.press(screen.getByText("Switch step"));
      expect(held()).toBe(false);
      expect(screen.getByTestId("relationship-choice").props.accessibilityState).not.toMatchObject({ disabled: true });
    });

    it.each([
      ["unlocks when a later finish says it wasn't stored", false, false],
      ["stays held when a later finish stops before the profile", null, true],
    ])("%s", async (_name, profileSaved, stays) => {
      await finishUnanswered();
      mocked.finishSetup.mockResolvedValue({ ...failure, profileSaved });
      await fireEvent.press(screen.getByText("Finish setup"));
      await fireEvent.press(screen.getByText("Switch step"));
      expect(held()).toBe(stays);
    });

    it("never unlocks once people are stored", async () => {
      await finishUnanswered();
      mocked.finishSetup.mockResolvedValue({ ...failure, profileSaved: true, peopleSaved: true });
      await fireEvent.press(screen.getByText("Finish setup"));
      mocked.finishSetup.mockResolvedValue({ ...failure, profileSaved: false });
      await fireEvent.press(screen.getByText("Finish setup"));
      mocked.joinMayBeStored.mockResolvedValue(false);
      await fireEvent.press(screen.getByText("Switch step"));
      expect(held()).toBe(true);
      expect(mocked.joinMayBeStored).not.toHaveBeenCalled();
    });

    it("ignores an answer that comes after they left the step", async () => {
      await finishUnanswered();
      let answer: (held: boolean) => void = () => {};
      mocked.joinMayBeStored.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
      await fireEvent.press(screen.getByText("Switch step"));
      await fireEvent.press(screen.getByText("Switch step"));
      await act(async () => answer(false));
      await fireEvent.press(screen.getByText("Switch step"));
      expect(held()).toBe(true);
    });
  });

  it("can still be changed when the finish stored nothing", async () => {
    mocked.finishSetup.mockResolvedValue({ ok: false, message: "Couldn't finish.", profileSaved: false, peopleSaved: false });
    await join();
    await chooseRelationship("Spouse");
    await fireEvent.press(screen.getByText("Finish setup"));
    expect(await screen.findByText("Couldn't finish.")).toBeTruthy();
    expect(screen.getByText("Choose a different household")).toBeTruthy();
  });
});

describe("Work step", () => {
  const open = () =>
    render(
      <SetupProvider start={start("h1", "Sampleton Family")}>
        <Work />
      </SetupProvider>,
    );

  it("saves the draft and rereads the member, which opens Home", async () => {
    mocked.finishSetup.mockResolvedValue({ ok: true, birthdayKept: false, familyFailed: false });
    await open();
    await fireEvent.changeText(screen.getByLabelText("Occupation"), "Teacher");
    await fireEvent.press(screen.getByText("Finish setup"));
    expect(mocked.finishSetup).toHaveBeenCalledTimes(1);
    const [who, save] = mocked.finishSetup.mock.calls[0];
    expect(who).toBe(viewer);
    expect(save.profile).toMatchObject({ first_name: "Riley", last_name: "Sampleton", family_id: "h1", occupation: "Teacher" });
    expect(mockReload).toHaveBeenCalledTimes(1);
  });

  it("stays in setup with the reason when the save fails, and saves again on the next try", async () => {
    mocked.finishSetup.mockResolvedValueOnce({
      ok: false,
      message: "Couldn't finish setting up your profile. Try again.",
      profileSaved: true,
      peopleSaved: false,
    });
    await open();
    await fireEvent.press(screen.getByText("Finish setup"));
    expect(await screen.findByText("Couldn't finish setting up your profile. Try again.")).toBeTruthy();
    expect(mockReload).not.toHaveBeenCalled();
    mocked.finishSetup.mockResolvedValue({ ok: true, birthdayKept: false, familyFailed: false });
    await fireEvent.press(screen.getByText("Finish setup"));
    expect(mocked.finishSetup).toHaveBeenCalledTimes(2);
    expect(mockReload).toHaveBeenCalledTimes(1);
  });

  it("can't be left while Finish setup is saving", async () => {
    let answer: (result: Awaited<ReturnType<typeof backend.finishSetup>>) => void = () => {};
    mocked.finishSetup.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await open();
    expect(mockScreenOptions).toMatchObject({ gestureEnabled: true, headerBackVisible: true });
    // The press settles only when the save does.
    const pressed = fireEvent.press(screen.getByText("Finish setup"));
    await waitFor(() => expect(mockScreenOptions).toMatchObject({ gestureEnabled: false, headerBackVisible: false }));
    answer({ ok: false, message: "Couldn't finish.", profileSaved: false, peopleSaved: false });
    await pressed;
    await waitFor(() => expect(mockScreenOptions).toMatchObject({ gestureEnabled: true, headerBackVisible: true }));
  });

  it("only rereads the member when Finish setup is pressed again after a save that landed", async () => {
    jest.useFakeTimers();
    try {
      mocked.finishSetup.mockResolvedValue({ ok: true, birthdayKept: false, familyFailed: false });
      await open();
      await fireEvent.press(screen.getByText("Finish setup"));
      await act(async () => {
        jest.advanceTimersByTime(10_000);
      });
      await fireEvent.press(screen.getByText("Finish setup"));
      expect(mocked.finishSetup).toHaveBeenCalledTimes(1);
      expect(mockReload).toHaveBeenCalledTimes(2);
      // Nothing saves again, so the stored answers can't be changed here.
      expect(screen.getByLabelText("Employer").props.editable).toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });

  it("sends a listed person under the same key when a save that failed is tried again", async () => {
    mocked.finishSetup.mockResolvedValueOnce({
      ok: false,
      message: "Couldn't finish setting up your profile. Try again.",
      profileSaved: true,
      peopleSaved: false,
    });
    const List = () => {
      const { addPerson } = useSetup();
      return (
        <>
          <Pressable onPress={() => addPerson({ ...EMPTY_PERSON, first_name: "Ava" }, "child")}>
            <Text>List Ava</Text>
          </Pressable>
          <Pressable onPress={() => addPerson({ ...EMPTY_PERSON, first_name: "Ben" }, "child")}>
            <Text>List Ben</Text>
          </Pressable>
          <Work />
        </>
      );
    };
    await render(
      <SetupProvider start={start("h1", "Sampleton Family")}>
        <List />
      </SetupProvider>,
    );
    await fireEvent.press(screen.getByText("List Ava"));
    await fireEvent.press(screen.getByText("List Ben"));
    await fireEvent.press(screen.getByText("Finish setup"));
    expect(await screen.findByText("Couldn't finish setting up your profile. Try again.")).toBeTruthy();
    mocked.finishSetup.mockResolvedValue({ ok: true, birthdayKept: false, familyFailed: false });
    await fireEvent.press(screen.getByText("Finish setup"));
    expect(mocked.finishSetup).toHaveBeenCalledTimes(2);
    const keys = (attempt: number) => mocked.finishSetup.mock.calls[attempt][1].people.map((person) => person.key);
    expect(keys(1)).toEqual(keys(0));
    expect(new Set(keys(0)).size).toBe(2);
    for (const key of keys(0)) expect(key).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  });

  it("doesn't send the listed people again when the step is opened again after a save that landed", async () => {
    mocked.finishSetup.mockResolvedValue({ ok: true, birthdayKept: false, familyFailed: false });
    const Steps = () => {
      const { addPerson } = useSetup();
      const [shown, setShown] = useState(true);
      return (
        <>
          <Pressable onPress={() => addPerson({ ...EMPTY_PERSON, first_name: "Ava" }, "child")}>
            <Text>List Ava</Text>
          </Pressable>
          <Pressable onPress={() => setShown(!shown)}>
            <Text>Leave or return</Text>
          </Pressable>
          {shown ? <Work /> : null}
        </>
      );
    };
    await render(
      <SetupProvider start={start("h1", "Sampleton Family")}>
        <Steps />
      </SetupProvider>,
    );
    await fireEvent.press(screen.getByText("List Ava"));
    await fireEvent.press(screen.getByText("Finish setup"));
    expect(mocked.finishSetup.mock.calls[0][1].people).toHaveLength(1);
    await fireEvent.press(screen.getByText("Leave or return"));
    await fireEvent.press(screen.getByText("Leave or return"));
    await fireEvent.press(screen.getByText("Finish setup"));
    expect(mocked.finishSetup).toHaveBeenCalledTimes(2);
    expect(mocked.finishSetup.mock.calls[1][1].people).toHaveLength(0);
  });
});
