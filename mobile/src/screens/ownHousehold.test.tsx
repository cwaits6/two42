import { fireEvent, render, screen } from "@testing-library/react-native";

import Household from "@/app/(member)/profile/household";
import type { HouseholdPerson } from "@/data/types";

const mockPush = jest.fn();
let mockHousehold: object;

jest.mock("expo-router", () => ({
  Stack: { Screen: () => null, Toolbar: Object.assign(() => null, { Button: () => null }) },
  useRouter: () => ({ push: mockPush }),
  useFocusEffect: () => {},
}));
jest.mock("@/services", () => ({ backend: { removeHouseholdPerson: jest.fn() }, session: { get: () => ({ status: "signedIn" }), subscribe: () => () => {} } }));
jest.mock("@/member/MemberContext", () => ({ useViewer: () => ({ userId: "me", role: "member" }) }));
jest.mock("@/screens/SuggestedChildrenCard", () => ({ SuggestedChildrenCard: () => null }));
jest.mock("@/screens/useOwnProfile", () => ({
  useOwnProfilePage: () => ({
    state: { status: "ready", data: { profile: { id: "me", first_name: "Ann", last_name: "Lee" }, household: mockHousehold } },
    reload: jest.fn(),
    refresh: jest.fn(),
    refreshing: false,
  }),
}));

const person = (id: string, first_name: string, over: Partial<HouseholdPerson>): HouseholdPerson => ({
  id,
  first_name,
  last_name: "Lee",
  preferred_name: null,
  relationship: "child",
  noAccount: true,
  ...over,
});
const household = (canEdit: boolean) => ({
  id: "h1",
  family_name: "Lee",
  photo_url: null,
  phoneOwner: null,
  phone_home: null,
  canEdit,
  people: [
    person("p1", "Bo", { noAccount: false, relationship: "spouse" }),
    person("p2", "Eli", { isMember: true, birth_month: 5, birth_day: 3 }),
    person("l1", "Sam", {}),
  ],
});
const HELP = "Only a church admin can take a member marked No account out of the household.";

it("lets the primary or spouse edit a member without an account, but not remove them", async () => {
  mockHousehold = household(true);
  await render(<Household />);
  expect(screen.getByText("Child · No account")).toBeTruthy();
  expect(screen.getByText(HELP)).toBeTruthy();
  expect(screen.queryByLabelText("Remove Eli Lee")).toBeNull();
  expect(screen.getByLabelText("Remove Sam Lee")).toBeTruthy();
  await fireEvent.press(screen.getByLabelText("Edit Eli Lee"));
  expect(mockPush).toHaveBeenLastCalledWith("/profile/household-member/p2");
  await fireEvent.press(screen.getByLabelText("Edit Sam Lee"));
  expect(mockPush).toHaveBeenLastCalledWith("/profile/household-member/l1?kind=person");
});

it("offers neither to anyone else, and never says they edit their own profile", async () => {
  mockHousehold = household(false);
  await render(<Household />);
  expect(screen.getByText("Child · No account")).toBeTruthy();
  expect(screen.queryByLabelText("Edit Eli Lee")).toBeNull();
  expect(screen.queryByLabelText("Remove Eli Lee")).toBeNull();
  expect(screen.queryByText(HELP)).toBeNull();
  expect(screen.getAllByText(/They edit their own profile/)).toHaveLength(1);
});

describe("the relationship on a person's row", () => {
  const rows = (people: HouseholdPerson[]) => ({ ...household(true), people });

  it("names a member without an account by their gender, and Child without one", async () => {
    mockHousehold = rows([
      person("p2", "Eli", { isMember: true, gender: "male" }),
      person("p3", "Zoe", { isMember: true, gender: "female" }),
      person("p4", "Robin", { isMember: true, gender: null }),
    ]);
    await render(<Household />);
    expect(screen.getByText("Son · No account")).toBeTruthy();
    expect(screen.getByText("Daughter · No account")).toBeTruthy();
    expect(screen.getByText("Child · No account")).toBeTruthy();
  });

  it("names a member with an account by their gender, and keeps every other relationship", async () => {
    mockHousehold = rows([
      person("p1", "Owen", { noAccount: false, gender: "male" }),
      person("p5", "Ivy", { noAccount: false, gender: "female" }),
      person("p6", "Robin", { noAccount: false }),
      person("p7", "Bo", { noAccount: false, relationship: "spouse", gender: "female" }),
    ]);
    await render(<Household />);
    expect(screen.getByText("Son")).toBeTruthy();
    expect(screen.getByText("Daughter")).toBeTruthy();
    expect(screen.getByText("Child")).toBeTruthy();
    expect(screen.getByText("Spouse")).toBeTruthy();
  });

  it("keeps Child for a child listed without an account", async () => {
    mockHousehold = rows([person("l1", "Sam", { birth_month: 5, birth_day: 3 }), person("l2", "Lee", {})]);
    await render(<Household />);
    expect(screen.getByText("Child · Birthday May 3")).toBeTruthy();
    expect(screen.getByText("Child")).toBeTruthy();
    expect(screen.queryByText(/Son|Daughter/)).toBeNull();
  });
});
