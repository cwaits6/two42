import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { ActionSheetIOS, Alert, type AlertButton } from "react-native";

import type { ChurchHousehold, ChurchHouseholdDetail, ListedPerson } from "@/data/churchHouseholdsBackend";
import { photoLinks } from "@/data/photoLinks";
import type { Viewer } from "@/data/types";
import { rosterChanges } from "@/screens/groupSettings/peopleChanges";
import { pickHouseholdJpeg } from "@/screens/pickPhoto";
import { backend } from "@/services";

import { Household } from "./Household";
import { HouseholdForm } from "./HouseholdForm";
import { householdNotice } from "./householdNotice";
import { deleteHouseholdConsequence, listedPersonInput, listedPersonFormOf } from "./householdRules";
import { AdminHouseholdPersonForm } from "./HouseholdPersonForm";
import { Households } from "./Households";

const mockPush = jest.fn();
const mockBack = jest.fn();
const mockDismissTo = jest.fn();
let mockViewer: Viewer;
let mockScreenOptions: { title?: string; headerSearchBarOptions?: { onChangeText: (e: { nativeEvent: { text: string } }) => void } } = {};

jest.mock("expo-router", () => {
  const { Text } = jest.requireActual("react-native");
  const Toolbar = Object.assign(({ children }: { children?: unknown }) => children ?? null, {
    Button: ({ children, onPress, accessibilityLabel, disabled }: { children?: string; onPress?: () => void; accessibilityLabel?: string; disabled?: boolean }) => (
      <Text accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? children} onPress={disabled ? undefined : onPress}>
        {children ?? accessibilityLabel}
      </Text>
    ),
    View: () => null,
  });
  return {
    Stack: {
      Screen: ({ options }: { options?: typeof mockScreenOptions }) => {
        if (options) mockScreenOptions = options;
        return null;
      },
      Toolbar,
    },
    Redirect: ({ href }: { href: string }) => <Text>{`Redirect to ${href}`}</Text>,
    useRouter: () => ({ push: mockPush, back: mockBack, dismissTo: mockDismissTo }),
    useFocusEffect: () => {},
    useIsFocused: () => true,
  };
});
jest.mock("@/member/MemberContext", () => ({
  useViewer: () => mockViewer,
  useMember: () => ({ viewer: mockViewer, groups: [], reload: jest.fn() }),
}));
jest.mock("@/data/photoLinks", () => ({ photoLinks: { forget: jest.fn() }, usePhotoLink: (stored?: string | null) => (stored ? `signed:${stored}` : null) }));
jest.mock("@/screens/pickPhoto", () => ({ pickHouseholdJpeg: jest.fn() }));
jest.mock("@/services", () => ({
  backend: {
    adminHouseholds: jest.fn(),
    adminHousehold: jest.fn(),
    saveAdminHousehold: jest.fn(),
    deleteAdminHousehold: jest.fn(),
    addListedPerson: jest.fn(),
    saveListedPerson: jest.fn(),
    removeListedPerson: jest.fn(),
    uploadHouseholdPhoto: jest.fn(),
    removeHouseholdPhoto: jest.fn(),
    hasOpenInvite: jest.fn(),
  },
}));

const b = jest.mocked(backend);
const base = { orgId: "o1", setupCompleted: true, firstName: null, preferredName: null, lastName: null, suffix: null, timeZone: "America/New_York", churchName: null };
const admin = { ...base, userId: "me", role: "admin" } as Viewer;
const member = { ...base, userId: "m1", role: "member" } as Viewer;

const household = (overrides: Partial<ChurchHousehold> = {}): ChurchHousehold => ({
  id: "h1",
  family_name: "Lee",
  address_line1: "1 Main St",
  address_line2: null,
  city: "Austin",
  state: "TX",
  postal_code: "78701",
  phone_home: null,
  phone_profile_id: null,
  anniversary_month: null,
  anniversary_day: null,
  anniversary_year: null,
  photo_url: null,
  members: [{ id: "p1", first_name: "Ann", last_name: "Lee", preferred_name: null, suffix: null }],
  ...overrides,
});

const sam: ListedPerson = {
  id: "f1",
  first_name: "Sam",
  last_name: "Lee",
  preferred_name: null,
  relationship: "spouse",
  birth_month: 3,
  birth_day: 14,
  birth_year: 1980,
  claimed_profile_id: null,
  listed_as_adult: false,
};

const detail = (overrides: Partial<ChurchHouseholdDetail> = {}): ChurchHouseholdDetail => ({
  household: household(),
  people: [sam],
  ...overrides,
});

/** Answers each alert by pressing the button with this label. */
function answerAlerts(label: string) {
  return jest.spyOn(Alert, "alert").mockImplementation((_title, _message, buttons?: AlertButton[]) => {
    buttons?.find((button) => button.text === label)?.onPress?.();
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.restoreAllMocks();
  mockViewer = admin;
  mockScreenOptions = {};
  householdNotice.take();
});

describe("only church admins", () => {
  it.each([
    ["Households", () => <Households />],
    ["Household", () => <Household householdId="h1" />],
    ["Add household", () => <HouseholdForm />],
    ["Edit household", () => <HouseholdForm householdId="h1" />],
    ["Add someone", () => <AdminHouseholdPersonForm householdId="h1" />],
  ])("turns a member away from %s without reading anything", async (_name, page) => {
    mockViewer = member;
    await render(page());
    expect(screen.getByText("Redirect to /profile")).toBeTruthy();
    expect(b.adminHouseholds).not.toHaveBeenCalled();
    expect(b.adminHousehold).not.toHaveBeenCalled();
  });
});

describe("Households", () => {
  it("lists every household with its members, searches them and adds one", async () => {
    b.adminHouseholds.mockResolvedValue([
      household(),
      household({ id: "h2", family_name: "Okafor", address_line1: null, city: null, members: [] }),
    ]);
    await render(<Households />);
    expect(await screen.findByText("2 households")).toBeTruthy();
    expect(screen.getByLabelText("Lee, 1 Main St, Austin, TX 78701 · Ann Lee")).toBeTruthy();
    expect(screen.getByLabelText("Okafor, No members")).toBeTruthy();

    mockScreenOptions.headerSearchBarOptions!.onChangeText({ nativeEvent: { text: "ann" } });
    expect(await screen.findByText("1 of 2 households")).toBeTruthy();
    mockScreenOptions.headerSearchBarOptions!.onChangeText({ nativeEvent: { text: "nobody" } });
    expect(await screen.findByText("No households match that search.")).toBeTruthy();

    await fireEvent.press(screen.getByLabelText("Add household"));
    expect(mockPush).toHaveBeenCalledWith("/profile/admin/households/form");
  });

  it("offers Add household on an empty church", async () => {
    b.adminHouseholds.mockResolvedValue([]);
    await render(<Households />);
    expect(await screen.findByText("No households yet.")).toBeTruthy();
  });
});

describe("A household", () => {
  it("lists and counts a member without an account once, though a listing is theirs", async () => {
    const tied = { ...sam, id: "f2", first_name: "Eli", claimed_profile_id: "p1", isMemberWithoutAccount: true };
    b.adminHousehold.mockResolvedValue(detail({ people: [sam, tied] }));
    const page = await render(<Household householdId="h1" />);
    expect(await screen.findByText("Sam Lee")).toBeTruthy();
    expect(screen.queryByText("Eli Lee")).toBeNull();
    expect(screen.queryByText("LISTED WITH AN ACCOUNT")).toBeNull();
    await page.unmount();
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    await render(<HouseholdForm householdId="h1" />);
    await fireEvent.press(await screen.findByText("Delete household"));
    expect(alert.mock.calls[0][1]).toBe(
      "Its 1 member is left without a household. The 1 person listed without an account is deleted. This can't be undone.",
    );
  });

  it("shows its members and the people listed without an account", async () => {
    b.adminHousehold.mockResolvedValue(detail());
    await render(<Household householdId="h1" />);
    await fireEvent.press(await screen.findByLabelText("Ann Lee"));
    expect(mockPush).toHaveBeenCalledWith("/profile/admin/members/p1");
    expect(screen.getByLabelText("Sam Lee, Spouse · March 14")).toBeTruthy();
    expect(screen.queryByText("LISTED WITH AN ACCOUNT")).toBeNull();
    await fireEvent.press(screen.getByText("Edit household"));
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/profile/admin/households/form", params: { id: "h1" } });
  });

  it("removes someone only after the alert, and says so", async () => {
    b.adminHousehold.mockResolvedValue(detail());
    b.removeListedPerson.mockResolvedValue({ ok: true });
    jest.spyOn(ActionSheetIOS, "showActionSheetWithOptions").mockImplementation((_o, pick) => pick(1));
    const alert = answerAlerts("Cancel");
    await render(<Household householdId="h1" />);
    await fireEvent.press(await screen.findByLabelText("More actions for Sam"));
    expect(alert).toHaveBeenCalledWith(
      "Remove Sam from this household?",
      "They won't be listed with this household in the directory anymore.",
      expect.any(Array),
    );
    expect(b.removeListedPerson).not.toHaveBeenCalled();

    alert.mockRestore();
    answerAlerts("Remove from household");
    await fireEvent.press(screen.getByLabelText("More actions for Sam"));
    expect(await screen.findByText("Removed Sam from the household.")).toBeTruthy();
    expect(b.removeListedPerson).toHaveBeenCalledWith(sam);
  });

  it("sends someone who made an account to Edit member instead of removing their record", async () => {
    b.adminHousehold.mockResolvedValue(detail({ people: [{ ...sam, claimed_profile_id: "p9" }] }));
    const sheet = jest.spyOn(ActionSheetIOS, "showActionSheetWithOptions").mockImplementation((_o, pick) => pick(1));
    const alert = jest.spyOn(Alert, "alert");
    await render(<Household householdId="h1" />);
    expect(await screen.findByText("LISTED WITH AN ACCOUNT")).toBeTruthy();
    expect(screen.getByText("No one is listed without an account yet.")).toBeTruthy();
    await fireEvent.press(await screen.findByLabelText("More actions for Sam"));
    expect(sheet.mock.calls[0][0].options).toEqual(["Edit", "Edit member", "Cancel"]);
    expect(mockPush).toHaveBeenCalledWith("/profile/admin/members/edit/p9");
    expect(alert).not.toHaveBeenCalled();
    expect(b.removeListedPerson).not.toHaveBeenCalled();
  });

  it("shows a failed removal as a failure", async () => {
    b.adminHousehold.mockResolvedValue(detail());
    b.removeListedPerson.mockResolvedValue({ ok: false, message: "Couldn't remove Sam. Try again." });
    jest.spyOn(ActionSheetIOS, "showActionSheetWithOptions").mockImplementation((_o, pick) => pick(1));
    answerAlerts("Remove from household");
    await render(<Household householdId="h1" />);
    await fireEvent.press(await screen.findByLabelText("More actions for Sam"));
    expect(await screen.findByText("Couldn't remove Sam. Try again.")).toBeTruthy();
    expect(screen.queryByText("Removed Sam from the household.")).toBeNull();
  });
});

describe("Add and Edit household", () => {
  it("refuses a household with no name and sends nothing", async () => {
    await render(<HouseholdForm />);
    await fireEvent.press(screen.getByLabelText("Add"));
    expect(screen.getByText("Enter a household name.")).toBeTruthy();
    expect(b.saveAdminHousehold).not.toHaveBeenCalled();
  });

  it("adds a household with the web's checks and closes with its notice", async () => {
    b.saveAdminHousehold.mockResolvedValue({ ok: true, id: "h3" });
    await render(<HouseholdForm />);
    await fireEvent.changeText(screen.getByLabelText("Household name *"), "okafor");
    await fireEvent.changeText(screen.getByLabelText("State"), "tx");
    await fireEvent.press(screen.getByLabelText("Add"));
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(b.saveAdminHousehold).toHaveBeenCalledWith(admin, null, expect.objectContaining({ family_name: "Okafor", state: "TX" }));
    expect(householdNotice.take()).toEqual({ ok: true, message: "Household added." });
  });

  it("stays open with the failure when a save fails", async () => {
    b.adminHousehold.mockResolvedValue(detail());
    b.saveAdminHousehold.mockResolvedValue({ ok: false, message: "Couldn't save the household. Try again." });
    await render(<HouseholdForm householdId="h1" />);
    await fireEvent.press(await screen.findByLabelText("Save"));
    expect(await screen.findByText("Couldn't save the household. Try again.")).toBeTruthy();
    expect(mockBack).not.toHaveBeenCalled();
  });

  it("deletes only after the web's question, then returns to the list", async () => {
    b.adminHousehold.mockResolvedValue(detail());
    b.deleteAdminHousehold.mockResolvedValue({ ok: true });
    const alert = answerAlerts("Delete household");
    await render(<HouseholdForm householdId="h1" />);
    await fireEvent.press(await screen.findByText("Delete household"));
    expect(alert).toHaveBeenCalledWith(
      "Delete Lee?",
      "Its 1 member is left without a household. The 1 person listed without an account is deleted. This can't be undone.",
      expect.any(Array),
    );
    await waitFor(() => expect(mockDismissTo).toHaveBeenCalledWith("/profile/admin/households"));
    expect(b.deleteAdminHousehold).toHaveBeenCalledWith(admin, "h1");
  });

  it("doesn't count someone listed who has since made an account a second time", async () => {
    b.adminHousehold.mockResolvedValue(detail({ people: [sam, { ...sam, id: "f2", claimed_profile_id: "p1", isMemberWithoutAccount: false }] }));
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    await render(<HouseholdForm householdId="h1" />);
    await fireEvent.press(await screen.findByText("Delete household"));
    expect(alert.mock.calls[0][1]).toBe(
      "Its 1 member is left without a household. The 1 person listed without an account is deleted. This can't be undone.",
    );
  });

  it("never reads a failed delete as done", async () => {
    b.adminHousehold.mockResolvedValue(detail());
    b.deleteAdminHousehold.mockResolvedValue({ ok: false, message: "Couldn't delete the household. Try again." });
    answerAlerts("Delete household");
    await render(<HouseholdForm householdId="h1" />);
    await fireEvent.press(await screen.findByText("Delete household"));
    expect(await screen.findByText("Couldn't delete the household. Try again.")).toBeTruthy();
    expect(mockDismissTo).not.toHaveBeenCalled();
    expect(householdNotice.take()).toBeNull();
  });

  it("shows a spouse's mobile standing in for the home phone, and clears it", async () => {
    b.adminHousehold.mockResolvedValue(detail({ household: household({ phone_profile_id: "p1" }) }));
    b.saveAdminHousehold.mockResolvedValue({ ok: true, id: "h1" });
    await render(<HouseholdForm householdId="h1" />);
    expect(await screen.findByText("Uses Ann’s mobile")).toBeTruthy();
    await fireEvent.press(screen.getByText("Clear"));
    await fireEvent.press(screen.getByLabelText("Save"));
    await waitFor(() => expect(b.saveAdminHousehold).toHaveBeenCalledWith(admin, "h1", expect.objectContaining({ phone_profile_id: null })));
  });
});

describe("Someone listed without an account", () => {
  it("adds them through the backend and closes with the web's notice", async () => {
    b.adminHousehold.mockResolvedValue(detail());
    b.addListedPerson.mockResolvedValue({ ok: true });
    await render(<AdminHouseholdPersonForm householdId="h1" />);
    await fireEvent.changeText(await screen.findByLabelText("First name *"), "ruth");
    await fireEvent.press(screen.getByLabelText("Add"));
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(b.addListedPerson).toHaveBeenCalledWith("h1", {
      first_name: "Ruth",
      last_name: null,
      relationship: "child",
      birth_month: null,
      birth_day: null,
      birth_year: null,
    });
    expect(householdNotice.take()).toEqual({ ok: true, message: "Ruth added." });
  });

  it("puts the route's refusal on its field", async () => {
    b.adminHousehold.mockResolvedValue(detail());
    b.saveListedPerson.mockResolvedValue({ ok: false, message: "Last name is too long.", field: "last_name" });
    await render(<AdminHouseholdPersonForm householdId="h1" personId="f1" />);
    await fireEvent.press(await screen.findByLabelText("Save"));
    expect(await screen.findByText("Last name is too long.")).toBeTruthy();
    expect(mockBack).not.toHaveBeenCalled();
  });

  it("asks before changing someone to Child deletes their birth year", async () => {
    b.adminHousehold.mockResolvedValue(detail());
    b.hasOpenInvite.mockResolvedValue(false);
    b.saveListedPerson.mockResolvedValue({ ok: true });
    const alert = answerAlerts("Cancel");
    await render(<AdminHouseholdPersonForm householdId="h1" personId="f1" />);
    await fireEvent.press(await screen.findByText("Child"));
    await fireEvent.press(screen.getByLabelText("Save"));
    await waitFor(() =>
      expect(alert).toHaveBeenCalledWith("Change Sam to Child?", "Saving deletes Sam's birth year. This can't be undone.", expect.any(Array)),
    );
    expect(b.saveListedPerson).not.toHaveBeenCalled();
  });

  it("asks nothing for an adult a church admin invited, and keeps their birth year", async () => {
    b.adminHousehold.mockResolvedValue(detail({ people: [{ ...sam, listed_as_adult: true }] }));
    b.saveListedPerson.mockResolvedValue({ ok: true });
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    await render(<AdminHouseholdPersonForm householdId="h1" personId="f1" />);
    await fireEvent.press(await screen.findByText("Child"));
    await fireEvent.press(screen.getByLabelText("Save"));
    await waitFor(() => expect(b.saveListedPerson).toHaveBeenCalled());
    expect(b.saveListedPerson.mock.calls[0]).toEqual(
      expect.arrayContaining([expect.objectContaining({ relationship: "child", birth_year: 1980 })]),
    );
    expect(b.hasOpenInvite).not.toHaveBeenCalled();
    expect(alert).not.toHaveBeenCalled();
  });
});

describe("household rules", () => {
  it("words the delete as the web does", () => {
    expect(deleteHouseholdConsequence(0, 0)).toBe("This can't be undone.");
    expect(deleteHouseholdConsequence(2, 3)).toBe(
      "Its 2 members are left without a household. The 3 people listed without an account are deleted. This can't be undone.",
    );
  });

  it("drops a child's birth year and checks names and dates", () => {
    const form = { ...listedPersonFormOf(null), first_name: "lily", birth_month: "7", birth_day: "19", birth_year: "2015" };
    expect(listedPersonInput(form, null)).toEqual({
      input: { first_name: "Lily", last_name: null, relationship: "child", birth_month: 7, birth_day: 19, birth_year: null },
    });
    expect(listedPersonInput({ ...form, first_name: "", birth_day: "40" }, null)).toEqual({
      errors: expect.objectContaining({ first_name: "Enter a first name.", birth_day: expect.any(String) }),
    });
  });
});

describe("a household's photo", () => {
  const jpeg = new ArrayBuffer(4);
  const withPhoto = (photo_url: string | null) => detail({ household: household({ photo_url }) });
  const pick = jest.mocked(pickHouseholdJpeg);

  beforeEach(() => {
    jest.clearAllMocks();
    mockViewer = admin;
  });

  it("is added from the phone's library, and shows once it is saved", async () => {
    b.adminHousehold.mockResolvedValueOnce(withPhoto(null)).mockResolvedValue(withPhoto("photo"));
    pick.mockResolvedValue(jpeg);
    b.uploadHouseholdPhoto.mockResolvedValue({ ok: true, stored: "photo" });
    await render(<Household householdId="h1" />);
    expect(await screen.findByText("Shown on the household's directory card in place of individual avatars.")).toBeTruthy();
    expect(screen.queryByText("Remove photo")).toBeNull();
    const before = rosterChanges.get();
    await fireEvent.press(screen.getByText("Add photo"));
    expect(b.uploadHouseholdPhoto).toHaveBeenCalledWith("h1", jpeg);
    expect(await screen.findByText("Household photo updated.")).toBeTruthy();
    // A failed signing held from when there was no photo would hide the new one.
    expect(photoLinks.forget).toHaveBeenCalledWith("photo");
    // The Directory stays open under the profile menu, and reads again on this.
    expect(rosterChanges.get()).toBe(before + 1);
    expect(await screen.findByText("Replace photo")).toBeTruthy();
    expect(screen.getByTestId("household-photo", { includeHiddenElements: true }).props.source).toEqual([{ uri: "signed:photo" }]);
  });

  it("is removed without a question, as on the web", async () => {
    b.adminHousehold.mockResolvedValueOnce(withPhoto("photo")).mockResolvedValue(withPhoto(null));
    b.removeHouseholdPhoto.mockResolvedValue({ ok: true });
    const alert = answerAlerts("Cancel");
    alert.mockClear();
    await render(<Household householdId="h1" />);
    await fireEvent.press(await screen.findByText("Remove photo"));
    expect(alert).not.toHaveBeenCalled();
    expect(b.removeHouseholdPhoto).toHaveBeenCalledWith("h1");
    expect(await screen.findByText("Household photo removed.")).toBeTruthy();
    expect(photoLinks.forget).toHaveBeenCalledWith("photo");
    expect(await screen.findByText("Add photo")).toBeTruthy();
  });

  it("changes nothing when no photo is picked", async () => {
    b.adminHousehold.mockResolvedValue(withPhoto("photo"));
    pick.mockResolvedValue(null);
    await render(<Household householdId="h1" />);
    await fireEvent.press(await screen.findByText("Replace photo"));
    await waitFor(() => expect(screen.getByLabelText("Replace photo")).toBeEnabled());
    expect(b.uploadHouseholdPhoto).not.toHaveBeenCalled();
    expect(b.adminHousehold).toHaveBeenCalledTimes(1);
  });

  it("holds both buttons while a photo uploads", async () => {
    b.adminHousehold.mockResolvedValue(withPhoto("photo"));
    pick.mockResolvedValue(jpeg);
    b.uploadHouseholdPhoto.mockReturnValue(new Promise(() => {}));
    await render(<Household householdId="h1" />);
    await fireEvent.press(await screen.findByText("Replace photo"));
    expect(screen.getByLabelText("Uploading…")).toBeDisabled();
    expect(screen.getByLabelText("Remove photo")).toBeDisabled();
  });

  it("says why it failed, and reads again only when something changed", async () => {
    b.adminHousehold.mockResolvedValue(withPhoto("photo"));
    pick.mockRejectedValueOnce(new Error("unreadable"));
    await render(<Household householdId="h1" />);
    await fireEvent.press(await screen.findByText("Replace photo"));
    expect(await screen.findByText("Couldn't upload the household photo. Try again.")).toBeTruthy();
    expect(b.adminHousehold).toHaveBeenCalledTimes(1);

    b.removeHouseholdPhoto.mockResolvedValue({ ok: false, message: "Couldn't remove the household photo. Try again.", changed: true });
    await fireEvent.press(screen.getByText("Remove photo"));
    expect(await screen.findByText("Couldn't remove the household photo. Try again.")).toBeTruthy();
    expect(b.adminHousehold).toHaveBeenCalledTimes(2);
    expect(screen.getByText("Remove photo")).toBeTruthy();
  });
});
