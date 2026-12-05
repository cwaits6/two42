import { fireEvent, render, screen } from "@testing-library/react-native";

import { ReadError } from "@/data/backend";
import type { GroupMembership, Viewer } from "@/data/types";
import { GroupContext } from "@/member/GroupContext";
import { backend } from "@/services";
import type { ServingCard } from "@/shared/servingCards";

import { ServingCards } from "./ServingCards";

const mockPush = jest.fn();
jest.mock("expo-router", () => ({ useRouter: () => ({ push: mockPush }), useFocusEffect: () => {} }));
jest.mock("@/services", () => ({ backend: { servingHome: jest.fn() } }));

const home = jest.mocked(backend.servingHome);

const viewer = { userId: "u1", orgId: "o1", timeZone: "America/Chicago" } as Viewer;
const group: GroupMembership = { groupId: "g1", name: "Group A", isLeader: false, permissions: [], color: "#B85C38" };
const card = (over: Partial<ServingCard> = {}): ServingCard => ({
  teamId: "t1",
  title: "Serving Team needs people",
  detail: "3 open dates · next is Sun, Nov 8",
  signedUp: false,
  href: "/g/g1/serving/t1",
  ...over,
});

const renderCards = () =>
  render(
    <GroupContext.Provider value={{ viewer, group }}>
      <ServingCards />
    </GroupContext.Provider>,
  );

beforeEach(() => jest.clearAllMocks());

describe("Home's serving cards", () => {
  it("asks a member on a team with an open date, and opens that team", async () => {
    home.mockResolvedValue([card()]);
    await renderCards();
    expect(await screen.findByText("Serving Team needs people")).toBeTruthy();
    expect(screen.getByText("3 open dates · next is Sun, Nov 8")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("See open dates"));
    expect(mockPush).toHaveBeenCalledWith("/g/g1/group/serving/t1", { withAnchor: true });
  });

  it("says so once the member is signed up, and still offers the open dates", async () => {
    home.mockResolvedValue([card({ signedUp: true })]);
    await renderCards();
    expect(await screen.findByText("You’re signed up")).toBeTruthy();
    expect(screen.queryByText("3 open dates · next is Sun, Nov 8")).toBeNull();
    expect(screen.getByLabelText("See open dates")).toBeTruthy();
  });

  it("shows nothing when no team needs anyone", async () => {
    home.mockResolvedValue([]);
    await renderCards();
    expect(screen.queryByLabelText("See open dates")).toBeNull();
  });

  it("says the read failed, with its reference, and nothing else", async () => {
    home.mockRejectedValue(new ReadError("REF123"));
    await renderCards();
    expect(await screen.findByText(/serving dates/)).toBeTruthy();
    expect(screen.getByText(/REF123/)).toBeTruthy();
  });
});
