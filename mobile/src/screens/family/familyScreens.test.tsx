import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { Alert, type AlertButton } from "react-native";

import type { Viewer } from "@/data/types";
import { backend } from "@/services";
import type { FamilyCandidate, FamilyRow } from "@/shared/familyLinks";

import { AddFamily } from "./AddFamily";
import { FamilyCard } from "./FamilyCard";
import { FamilySection } from "./FamilySection";

const mockPush = jest.fn();
const mockBack = jest.fn();
let mockViewer: Viewer;

jest.mock("expo-router", () => {
  const { Text } = jest.requireActual("react-native");
  const Toolbar = Object.assign(({ children }: { children?: unknown }) => children ?? null, {
    Button: ({ children, onPress }: { children?: string; onPress?: () => void }) => <Text onPress={onPress}>{children}</Text>,
  });
  return {
    Stack: { Screen: () => null, Toolbar },
    Redirect: ({ href }: { href: string }) => <Text>{`Redirect to ${href}`}</Text>,
    useRouter: () => ({ push: mockPush, back: mockBack }),
  };
});
jest.mock("expo-symbols", () => ({ SymbolView: () => null }));
jest.mock("@/ui/Avatar", () => ({ Avatar: () => null }));
jest.mock("@/member/MemberContext", () => ({ useViewer: () => mockViewer }));
jest.mock("@/services", () => ({
  backend: {
    myFamily: jest.fn(),
    searchFamily: jest.fn(),
    suggestFamily: jest.fn(),
    askFamily: jest.fn(),
    acceptFamily: jest.fn(),
    declineFamily: jest.fn(),
    cancelFamily: jest.fn(),
    removeFamily: jest.fn(),
    churchMember: jest.fn(),
    searchMemberFamily: jest.fn(),
    addMemberFamily: jest.fn(),
  },
}));

const b = jest.mocked(backend);

const row = (id: string, first_name: string, over: Partial<FamilyRow>): FamilyRow => ({
  kind: "link",
  id,
  person_id: `p-${id}`,
  person_is: "parent",
  first_name,
  last_name: "Faker",
  preferred_name: null,
  suffix: null,
  avatar_url: null,
  gender: null,
  has_login: true,
  ...over,
});
const candidate = (id: string, first_name: string, refusal: string | null = null): FamilyCandidate => ({
  id,
  first_name,
  last_name: "Faker",
  preferred_name: null,
  suffix: null,
  avatar_url: null,
  has_login: true,
  refusal,
});

/** Answers each alert by pressing the button with this label. */
const answerAlerts = (label: string) =>
  jest.spyOn(Alert, "alert").mockImplementation((_title, _message, buttons?: AlertButton[]) => {
    buttons?.find((button) => button.text === label)?.onPress?.();
  });

beforeEach(() => {
  jest.clearAllMocks();
  jest.restoreAllMocks();
  mockViewer = { userId: "me", orgId: "o1", role: "member" } as Viewer;
  b.myFamily.mockResolvedValue([]);
  b.suggestFamily.mockResolvedValue([]);
  b.searchFamily.mockResolvedValue([]);
});

describe("the Family card", () => {
  it("lists requests got, then parents and children, then requests sent", async () => {
    b.myFamily.mockResolvedValue([
      row("s1", "Wes", { kind: "sent" }),
      row("s2", "Rowan", { kind: "sent", has_login: false }),
      row("c1", "Zoe", { person_is: "child", gender: "female" }),
      row("p1", "Isaac", {}),
      row("g1", "Leo", { kind: "got", person_is: "child" }),
    ]);
    await render(<FamilyCard refreshes={0} />);
    await screen.findByText("Isaac Faker");
    expect(screen.getAllByTestId(/^family-row-/).map((node) => node.props.testID)).toEqual([
      "family-row-g1",
      "family-row-p1",
      "family-row-c1",
      "family-row-s1",
      "family-row-s2",
    ]);
    for (const text of [
      "Leo Faker says you are their parent.",
      "Parent",
      "Daughter",
      "Waiting for Wes to accept",
      "Waiting for a church admin to accept for Rowan",
    ]) {
      expect(screen.getByText(text)).toBeTruthy();
    }
  });

  it("says when there is nobody, and opens Add family", async () => {
    await render(<FamilyCard refreshes={0} />);
    expect(await screen.findByText("No family added.")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("add-family"));
    expect(mockPush).toHaveBeenCalledWith("/profile/add-family");
  });

  it("says which links other people don't see", async () => {
    b.myFamily.mockResolvedValue([row("p1", "Isaac", { person_hidden: true }), row("p2", "Ruth", { viewer_hidden: true, person_hidden: true })]);
    await render(<FamilyCard refreshes={0} />);
    expect(await screen.findByText("Hidden from the directory. Other people don't see this.")).toBeTruthy();
    expect(screen.getByText("You're hidden from the directory. Other people don't see this.")).toBeTruthy();
  });

  it("accepts at once, and reads the list again", async () => {
    b.myFamily.mockResolvedValueOnce([row("g1", "Leo", { kind: "got", person_is: "child" })]);
    b.myFamily.mockResolvedValue([row("l1", "Leo", { person_is: "child", gender: "male" })]);
    b.acceptFamily.mockResolvedValue({ ok: true });
    await render(<FamilyCard refreshes={0} />);
    await fireEvent.press(await screen.findByLabelText("Accept Leo Faker's request"));
    expect(b.acceptFamily).toHaveBeenCalledWith("g1");
    expect(await screen.findByText("Son")).toBeTruthy();
  });

  it("asks before declining", async () => {
    b.myFamily.mockResolvedValue([row("g1", "Leo", { kind: "got", person_is: "child" })]);
    b.declineFamily.mockResolvedValue({ ok: false, gone: true });
    const cancelled = answerAlerts("Cancel");
    await render(<FamilyCard refreshes={0} />);
    await fireEvent.press(await screen.findByTestId("family-decline-g1"));
    expect(cancelled).toHaveBeenCalledWith(
      "Decline Leo Faker's request?",
      "They aren't told, and they can't ask you again. You can still add them later.",
      expect.any(Array),
    );
    expect(b.declineFamily).not.toHaveBeenCalled();
    const alert = answerAlerts("Decline");
    alert.mockClear();
    await fireEvent.press(screen.getByTestId("family-decline-g1"));
    await waitFor(() => expect(b.declineFamily).toHaveBeenCalledWith("g1"));
    await waitFor(() => expect(b.myFamily).toHaveBeenCalledTimes(2));
    // A request withdrawn meanwhile is no failure to report.
    expect(alert).toHaveBeenCalledTimes(1);
  });

  it("asks before removing, and says when it couldn't", async () => {
    b.myFamily.mockResolvedValue([row("p1", "Isaac", {})]);
    b.removeFamily.mockResolvedValue({ ok: false, code: "XX000" });
    const alert = answerAlerts("Remove");
    await render(<FamilyCard refreshes={0} />);
    await fireEvent.press(await screen.findByTestId("family-remove-p1"));
    expect(alert).toHaveBeenCalledWith(
      "Remove Isaac Faker from your family?",
      "Isaac no longer shows as your parent, and you no longer show as theirs. Isaac isn't told.",
      expect.any(Array),
    );
    await waitFor(() => expect(alert).toHaveBeenCalledWith("Couldn't save. Try again."));
  });

  it("cancels a request at once", async () => {
    b.myFamily.mockResolvedValue([row("s1", "Wes", { kind: "sent" })]);
    b.cancelFamily.mockResolvedValue({ ok: true });
    await render(<FamilyCard refreshes={0} />);
    await fireEvent.press(await screen.findByLabelText("Cancel request to Wes Faker"));
    expect(b.cancelFamily).toHaveBeenCalledWith("s1");
    await waitFor(() => expect(b.myFamily).toHaveBeenCalledTimes(2));
  });
});

describe("Add family", () => {
  const disabled = () => screen.getByTestId("family-send").props.accessibilityState?.disabled as boolean;

  it("sends a request to a person suggested by last name, and goes back", async () => {
    b.suggestFamily.mockResolvedValue([candidate("r1", "Ruth")]);
    b.askFamily.mockResolvedValue({ ok: true });
    await render(<AddFamily />);
    expect(await screen.findByText("PEOPLE WITH YOUR LAST NAME")).toBeTruthy();
    expect(disabled()).toBe(true);
    await fireEvent.press(screen.getByTestId("family-person-r1"));
    expect(disabled()).toBe(true);
    await fireEvent.press(screen.getByText("My parent"));
    await fireEvent.press(screen.getByText("Send request"));
    expect(b.askFamily).toHaveBeenCalledWith("r1", "parent");
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
  });

  it("searches from two letters, hiding the suggestions, and says when nobody matches", async () => {
    b.suggestFamily.mockResolvedValue([candidate("r1", "Ruth")]);
    b.searchFamily.mockImplementation(async (query) => (query === "ben" ? [candidate("b1", "Ben")] : []));
    await render(<AddFamily />);
    await screen.findByText("PEOPLE WITH YOUR LAST NAME");
    await fireEvent.changeText(screen.getByTestId("family-search"), "b");
    expect(screen.queryByText("PEOPLE WITH YOUR LAST NAME")).toBeNull();
    expect(screen.queryByText("Searching…")).toBeNull();
    await fireEvent.changeText(screen.getByTestId("family-search"), "ben");
    expect(screen.getByText("Searching…")).toBeTruthy();
    expect(await screen.findByText("Ben Faker")).toBeTruthy();
    expect(b.searchFamily.mock.calls).toEqual([["ben"]]);
    await fireEvent.changeText(screen.getByTestId("family-search"), "nobody");
    expect(await screen.findByText("No one matches that name.")).toBeTruthy();
  });

  it("says when the search fails", async () => {
    b.searchFamily.mockRejectedValue(new Error("down"));
    await render(<AddFamily />);
    await fireEvent.changeText(screen.getByTestId("family-search"), "ben");
    expect(await screen.findByText("Couldn't load the search.")).toBeTruthy();
  });

  it.each([
    ["family", "Ben is already in your family."],
    ["household", "Ben is in your household."],
    ["asked", "You already asked Ben."],
    ["blocked", "You blocked Ben. Unblock them to ask."],
  ])("says why someone can't be asked (%s), and sends nothing", async (refusal, message) => {
    b.searchFamily.mockResolvedValue([candidate("b1", "Ben", refusal)]);
    await render(<AddFamily />);
    await fireEvent.changeText(screen.getByTestId("family-search"), "ben");
    await fireEvent.press(await screen.findByTestId("family-person-b1"));
    expect(screen.getByText(message)).toBeTruthy();
    await fireEvent.press(screen.getByText("My child"));
    expect(disabled()).toBe(true);
    await fireEvent.press(screen.getByText("Change"));
    expect(screen.getByTestId("family-search")).toBeTruthy();
  });

  it("stays open with the reason when the server refuses", async () => {
    b.suggestFamily.mockResolvedValue([candidate("r1", "Ruth")]);
    b.askFamily.mockResolvedValueOnce({ ok: false, code: "FL001" }).mockRejectedValueOnce(new Error("offline"));
    await render(<AddFamily />);
    await fireEvent.press(await screen.findByTestId("family-person-r1"));
    await fireEvent.press(screen.getByText("My parent"));
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await fireEvent.press(screen.getByText("Send request"));
      expect(await screen.findByText("Couldn't send the request. Try again.")).toBeTruthy();
    }
    expect(mockBack).not.toHaveBeenCalled();
  });

  it("adds for a member without an account, for a church admin only", async () => {
    const turnedAway = await render(<AddFamily memberId="m1" />);
    expect(screen.getByText("Redirect to /profile")).toBeTruthy();
    expect(b.churchMember).not.toHaveBeenCalled();
    await turnedAway.unmount();

    mockViewer = { ...mockViewer, role: "admin" };
    b.churchMember.mockResolvedValue({ profile: { id: "m1", first_name: "Rowan", last_name: "Nologin", preferred_name: null } } as never);
    b.searchMemberFamily.mockResolvedValue([candidate("b1", "Ben")]);
    b.addMemberFamily.mockResolvedValue({ ok: true });
    await render(<AddFamily memberId="m1" />);
    await fireEvent.changeText(await screen.findByTestId("family-search"), "ben");
    await fireEvent.press(await screen.findByTestId("family-person-b1"));
    await fireEvent.press(screen.getByText("Child of Rowan"));
    await fireEvent.press(screen.getByTestId("family-send"));
    expect(b.searchMemberFamily).toHaveBeenCalledWith("m1", "ben");
    expect(b.addMemberFamily).toHaveBeenCalledWith("m1", "b1", "child");
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(b.suggestFamily).not.toHaveBeenCalled();
  });
});

describe("the Family section of an entry", () => {
  const ruth = { id: "r1", first_name: "Ruth", last_name: "Faker", preferred_name: null, suffix: null, label: "Parent" };

  it("opens a relative's entry, and leaves out the section with nobody in it", async () => {
    const open = jest.fn();
    const shown = await render(<FamilySection relatives={[ruth]} onOpen={(id) => () => open(id)} />);
    expect(screen.getByText("Parent")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("family-r1"));
    expect(open).toHaveBeenCalledWith("r1");
    await shown.rerender(<FamilySection relatives={[]} />);
    expect(screen.queryByText("FAMILY")).toBeNull();
  });
});
