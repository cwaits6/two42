import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";

import ServingTeam from "@/app/(member)/g/[groupId]/group/serving/[teamId]";
import Serving from "@/app/(member)/g/[groupId]/group/serving/index";
import type { ServingIndexRead, ServingTeam as Team, ServingTeamRead } from "@/data/servingBackend";
import type { GroupMembership, Viewer } from "@/data/types";
import { GroupContext } from "@/member/GroupContext";
import { backend } from "@/services";
import type { TeamAccess } from "@/shared/teamRequests";
import { useWide } from "@/ui/ListDetail";

import { servingListNotice } from "./teamNotices";

const mockPush = jest.fn();
const mockReplace = jest.fn();
jest.mock("expo-router", () => ({
  Stack: { Screen: () => null },
  useRouter: () => ({ push: mockPush, replace: mockReplace }),
  useLocalSearchParams: () => ({ teamId: "t1" }),
  useIsFocused: () => true,
  useFocusEffect: (effect: () => void) => jest.requireActual("react").useEffect(effect, [effect]),
}));
jest.mock("@/data/photoLinks", () => ({ usePhotoLink: () => null }));
jest.mock("@/shared/openWeb", () => ({ openWeb: jest.fn() }));
jest.mock("@/ui/ListDetail", () => {
  const React = jest.requireActual("react");
  const actual = jest.requireActual("@/ui/ListDetail");
  const useWide = jest.fn(() => false);
  return {
    ...actual,
    useWide,
    useSelection: (hrefFor: (id: string) => string) => {
      const [selected, setSelected] = React.useState(null);
      const wide = useWide();
      return {
        wide,
        selected: wide ? selected : null,
        open: (id: string) => (wide ? setSelected(id) : mockPush(hrefFor(id))),
        clear: () => setSelected(null),
      };
    },
  };
});
jest.mock("@/services", () => ({
  backend: {
    servingTeams: jest.fn(),
    servingTeam: jest.fn(),
    servingTeamNote: jest.fn(),
    teamReading: jest.fn(async () => ({ about: { text: null }, items: [] })),
    servingTeamPeople: jest.fn(),
    teamChat: jest.fn(),
    servingCancelRequest: jest.fn(),
  },
}));

const viewer = { userId: "u1", orgId: "o1", timeZone: "America/Chicago" } as Viewer;
const group: GroupMembership = { groupId: "g1", name: "Group A", isLeader: false, permissions: [], color: "#B85C38" };
const team = (id: string, name: string, over: Partial<Team> = {}): Team => ({
  id,
  name,
  description: null,
  color: null,
  is_serving_role: false,
  join_requests_open: false,
  ...over,
});
const access = (id: string, over: Partial<TeamAccess> = {}): TeamAccess => ({
  team_id: id,
  signups_on: false,
  sees_dates: false,
  can_answer: false,
  on_team: false,
  request_asked_at: null,
  can_open: true,
  ...over,
});
const WAITING = access("t1", { request_asked_at: "2026-11-04T15:00:00Z" });
const list = (): ServingIndexRead => ({
  today: "2026-11-04",
  teams: [team("t1", "Greeters"), team("t2", "Ushers", { join_requests_open: true })],
  access: { t1: WAITING, t2: access("t2") },
  settings: {},
  rosters: {},
  memberships: {},
  covered: {},
});
const page = (): ServingTeamRead => ({
  today: "2026-11-04",
  team: team("t1", "Greeters"),
  access: WAITING,
  settings: null,
  membership: null,
  dates: [],
  signups: [],
  past: [],
  self: { family_id: null, relationship: null },
  spouse: null,
});

const show = (screenOf: () => React.JSX.Element) => {
  const Page = screenOf;
  return render(
    <GroupContext.Provider value={{ viewer, group }}>
      <Page />
    </GroupContext.Provider>,
  );
};

beforeEach(() => {
  jest.clearAllMocks();
  servingListNotice.take();
  jest.mocked(useWide).mockReturnValue(false);
  jest.mocked(backend.servingTeams).mockResolvedValue(list());
  // The team no longer takes requests, so the cancelled one was the only way in.
  jest.mocked(backend.servingTeam).mockResolvedValueOnce(page()).mockResolvedValue(null);
  jest.mocked(backend.servingTeamNote).mockResolvedValue(null);
  jest.mocked(backend.teamChat).mockResolvedValue(null);
  jest.mocked(backend.servingCancelRequest).mockResolvedValue({ ok: true, message: "Request cancelled." });
});

describe("cancelling a request that closes the team's page", () => {
  it("goes to the Serving list, which says the request is cancelled until a team is opened", async () => {
    const teamPage = await show(ServingTeam);
    await fireEvent.press(await screen.findByText("Cancel request"));
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("/g/g1/group/serving"));
    await teamPage.unmount();

    await show(Serving);
    expect(await screen.findByText("Request cancelled.")).toBeTruthy();
    await fireEvent.press(await screen.findByTestId("serving-team-t2"));
    expect(mockPush).toHaveBeenCalledWith("/g/g1/group/serving/t2");
    expect(screen.queryByText("Request cancelled.")).toBeNull();
  });

  it("beside the list, says so and closes the team", async () => {
    jest.mocked(useWide).mockReturnValue(true);
    await show(Serving);
    await fireEvent.press(await screen.findByTestId("serving-team-t1"));
    await fireEvent.press(await screen.findByText("Cancel request"));
    expect(await screen.findByText("Choose a team to see its dates.")).toBeTruthy();
    expect(screen.getByText("Request cancelled.")).toBeTruthy();
    expect(screen.queryByText("This team isn’t open to you.")).toBeNull();
    expect(mockReplace).not.toHaveBeenCalled();
  });
});
