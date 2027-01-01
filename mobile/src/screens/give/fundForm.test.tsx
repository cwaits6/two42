import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { Alert } from "react-native";

import type { EditableFund, FundFormRead } from "@/data/fundWrites";
import { backend } from "@/services";
import { PAYMENT_METHODS } from "@/shared/givingMethods";

import { confirmMessage, FundForm, formStewardNames, pausedMessage, retireHint } from "./FundForm";
import { fundSession } from "./fundSession";
import { PersonPicker } from "./PersonPicker";
import { matchingMembers, personPicker } from "./pickPersonStore";

const mockPush = jest.fn();
const mockBack = jest.fn();
const mockGroup = { groupId: "g1", name: "Group B", isLeader: false, permissions: [] as string[], color: "" };

jest.mock("expo-router", () => {
  const { Pressable, Text } = jest.requireActual("react-native");
  const Toolbar = ({ children }: { children: React.ReactNode }) => children;
  Toolbar.Button = function ToolbarButton(props: { children?: string; onPress: () => void; disabled?: boolean; accessibilityLabel?: string }) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={props.accessibilityLabel ?? props.children}
        disabled={props.disabled}
        onPress={props.onPress}
      >
        <Text>{props.children ?? ""}</Text>
      </Pressable>
    );
  };
  return {
    Stack: { Screen: () => null, Toolbar },
    useRouter: () => ({ push: mockPush, back: mockBack, dismissTo: jest.fn() }),
    useIsFocused: () => true,
    useFocusEffect: () => undefined,
  };
});
jest.mock("expo-symbols", () => ({ SymbolView: () => null }));
jest.mock("@/ui/Avatar", () => ({ Avatar: () => null }));
jest.mock("@/screens/giveActions", () => ({}));
jest.mock("@expo/ui/community/datetime-picker", () => {
  const { View } = jest.requireActual("react-native");
  return { __esModule: true, default: (props: object) => <View {...props} /> };
});
jest.mock("@/services", () => ({
  backend: { fundForm: jest.fn(), saveFund: jest.fn(), setFundLive: jest.fn(), deleteFund: jest.fn() },
}));
jest.mock("@/member/GroupContext", () => ({
  useGroup: () => ({ viewer: { userId: "u1", orgId: "o1", timeZone: "America/Chicago" }, group: mockGroup }),
}));

const api = jest.mocked(backend);
const members = [
  { id: "u1", name: "Henry Mockingham", initials: "HM", photo: null },
  { id: "p2", name: "Chloe Mockingham", initials: "CM", photo: null },
];
const fund = (over: Partial<EditableFund> = {}): EditableFund => ({
  id: "f1",
  name: "Retreat",
  description: null,
  steward_id: "p2",
  co_steward_id: null,
  steward_role: null,
  retire_on: null,
  needs_review: false,
  is_active: true,
  methods: [{ method: "paypal", custom_handle: "retreat" }],
  ...over,
});
const formRead = (over: Partial<FundFormRead> = {}): FundFormRead => ({
  members,
  fund: null,
  stewardsCanManage: true,
  today: "2027-06-09",
  ...over,
});

async function show(id?: string) {
  await render(<FundForm id={id} />);
  await act(async () => {});
}

beforeEach(() => {
  jest.clearAllMocks();
  mockGroup.isLeader = false;
  mockGroup.permissions = [];
});

describe("FundForm", () => {
  it("fixes the recipient to the member adding a fund without Manage giving", async () => {
    api.fundForm.mockResolvedValue(formRead());
    await show();
    expect(screen.getByText("Posting to Group B")).toBeTruthy();
    expect(screen.getByTestId("fund-recipient").props.accessibilityRole).toBeUndefined();
    expect(screen.getByText("Henry Mockingham")).toBeTruthy();
  });

  it("shows the web's messages for each missing field and saves nothing", async () => {
    mockGroup.isLeader = true;
    api.fundForm.mockResolvedValue(formRead());
    await show();
    await fireEvent(screen.getByTestId("fund-method-venmo-on"), "valueChange", true);
    await fireEvent.press(screen.getByLabelText("Add fund"));
    expect(screen.getByText("Enter a fund name.")).toBeTruthy();
    expect(screen.getByText("Enter the Venmo account, or turn Venmo off.")).toBeTruthy();
    await fireEvent(screen.getByTestId("fund-method-venmo-on"), "valueChange", false);
    await fireEvent.press(screen.getByLabelText("Add fund"));
    expect(screen.getByText("Turn on at least one payment method.")).toBeTruthy();
    expect(api.saveFund).not.toHaveBeenCalled();
  });

  it("adds a fund with the web's payload, then tells Give", async () => {
    api.fundForm.mockResolvedValue(formRead());
    api.saveFund.mockResolvedValue({ ok: true, id: "f9" });
    await show();
    await fireEvent.changeText(screen.getByTestId("fund-name"), " Snacks ");
    await fireEvent(screen.getByTestId("fund-method-zelle-on"), "valueChange", true);
    await fireEvent.changeText(screen.getByTestId("fund-method-zelle"), "henry@example.test");
    expect(screen.getByText("How members see it")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Add fund"));
    await act(async () => {});
    expect(api.saveFund).toHaveBeenCalledWith(
      expect.anything(),
      "g1",
      null,
      { name: "Snacks", description: null, steward_id: "u1", co_steward_id: null, steward_role: null, retire_on: null },
      expect.objectContaining({ zelle: { enabled: true, custom: "henry@example.test" } }),
      false,
    );
    expect(fundSession.get().notice).toEqual({ kind: "success", text: "Fund added." });
    expect(mockBack).toHaveBeenCalled();
  });

  it("becomes Edit fund for a new fund whose methods failed, so saving again doesn't add a second", async () => {
    api.fundForm.mockResolvedValue(formRead());
    api.saveFund.mockResolvedValueOnce({ ok: false, message: "Fund saved, but couldn't save its payment methods. Try again.", changed: true, id: "f9" });
    await show();
    await fireEvent.changeText(screen.getByTestId("fund-name"), "Snacks");
    await fireEvent(screen.getByTestId("fund-method-zelle-on"), "valueChange", true);
    await fireEvent.changeText(screen.getByTestId("fund-method-zelle"), "henry@example.test");
    await fireEvent.press(screen.getByLabelText("Add fund"));
    await act(async () => {});
    expect(screen.getByText("Fund saved, but couldn't save its payment methods. Try again.")).toBeTruthy();
    api.saveFund.mockResolvedValueOnce({ ok: true, id: "f9" });
    await fireEvent.press(screen.getByLabelText("Save changes"));
    await act(async () => {});
    expect(api.saveFund).toHaveBeenLastCalledWith(expect.anything(), "g1", "f9", expect.anything(), expect.anything(), false);
  });

  it("lets whoever manages giving choose the recipient, and clears a second person who becomes it", async () => {
    mockGroup.permissions = ["giving"];
    api.fundForm.mockResolvedValue(formRead({ fund: fund({ co_steward_id: "u1" }) }));
    await show("f1");
    await fireEvent.press(screen.getByTestId("fund-recipient"));
    expect(mockPush).toHaveBeenCalledWith("/g/g1/group/give/fund-person");
    await act(async () => personPicker.get()!.choose("u1"));
    expect(screen.getByLabelText("Henry Mockingham")).toBeTruthy();
    expect(screen.getByLabelText("Nobody")).toBeTruthy();
  });

  it("offers Confirm fund only to whoever manages giving, on a paused fund, and lists what it confirms", async () => {
    mockGroup.isLeader = true;
    api.fundForm.mockResolvedValue(formRead({ fund: fund({ needs_review: true }) }));
    api.saveFund.mockResolvedValue({ ok: true, id: "f1" });
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    await show("f1");
    expect(screen.getByText("Needs review")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("fund-confirm"));
    const [title, message, buttons] = alert.mock.calls[0];
    expect(title).toBe("Confirm Retreat?");
    expect(message).toBe("Goes to Chloe Mockingham\n\nPayment methods\nPayPal: retreat\n\nMembers can give to it on the Give page again.");
    await act(async () => buttons![1].onPress!());
    expect(api.saveFund).toHaveBeenCalledWith(expect.anything(), "g1", "f1", expect.anything(), expect.anything(), true);
    expect(fundSession.get().notice).toEqual({ kind: "success", text: "Fund confirmed." });
  });

  it("gives the recipient of a paused fund no Confirm fund", async () => {
    api.fundForm.mockResolvedValue(formRead({ fund: fund({ steward_id: "u1", needs_review: true }) }));
    await show("f1");
    expect(screen.getByText(pausedMessage(false, true))).toBeTruthy();
    expect(screen.queryByTestId("fund-confirm")).toBeNull();
    expect(screen.getByText("Retire fund")).toBeTruthy();
  });

  it("says where to reopen a fund before it is retired, and not once it is", async () => {
    api.fundForm.mockResolvedValue(formRead({ fund: fund({ steward_id: "u1" }) }));
    await show("f1");
    expect(screen.getByTestId("fund-retire-hint").props.children).toBe(retireHint(false));
    expect(retireHint(false)).toContain("You can reopen it from Hidden from members on the Give page.");
    await screen.unmount();

    api.fundForm.mockResolvedValue(formRead({ fund: fund({ steward_id: "u1", needs_review: true }) }));
    await show("f1");
    expect(screen.getByTestId("fund-retire-hint").props.children).toBe(retireHint(true));
    expect(retireHint(true)).toContain("After a leader confirms it, you can reopen it from Hidden from members on the Give page.");
    await screen.unmount();

    api.fundForm.mockResolvedValue(formRead({ fund: fund({ steward_id: "u1", is_active: false }) }));
    await show("f1");
    expect(screen.getByText("Reopen fund")).toBeTruthy();
    expect(screen.queryByTestId("fund-retire-hint")).toBeNull();
  });

  it("stays on the form with the failure when reopening changed no row", async () => {
    api.fundForm.mockResolvedValue(formRead({ fund: fund({ steward_id: "u1", is_active: false }) }));
    api.setFundLive.mockResolvedValue({ ok: false, message: "Couldn't reopen the fund. Try again." });
    fundSession.say(null);
    await show("f1");
    await fireEvent.press(screen.getByText("Reopen fund"));
    await act(async () => {});
    expect(screen.getByText("Couldn't reopen the fund. Try again.")).toBeTruthy();
    expect(fundSession.get().notice).toBeNull();
  });

  it("hides Retire and Reopen on a fund both paused and retired", async () => {
    mockGroup.isLeader = true;
    api.fundForm.mockResolvedValue(formRead({ fund: fund({ needs_review: true, is_active: false }) }));
    await show("f1");
    expect(screen.queryByTestId("fund-live")).toBeNull();
    expect(screen.getByTestId("fund-delete")).toBeTruthy();
  });

  it("reopens by the last day a failed save stored", async () => {
    mockGroup.isLeader = true;
    api.fundForm.mockResolvedValue(formRead({ fund: fund({ is_active: false, retire_on: "2027-01-01" }) }));
    api.saveFund.mockResolvedValue({ ok: false, message: "No methods.", changed: true, id: "f1" });
    api.setFundLive.mockResolvedValue({ ok: true });
    await show("f1");
    await fireEvent(screen.getByTestId("fund-retire-on"), "valueChange", false);
    await fireEvent.press(screen.getByLabelText("Save changes"));
    await act(async () => {});
    await fireEvent.press(screen.getByText("Reopen fund"));
    await act(async () => {});
    expect(api.setFundLive.mock.calls[0][2]).toEqual({ id: "f1", retire_on: null });
  });

  it("reopens a retired fund and deletes a fund after asking", async () => {
    mockGroup.isLeader = true;
    api.fundForm.mockResolvedValue(formRead({ fund: fund({ is_active: false }) }));
    api.setFundLive.mockResolvedValue({ ok: true });
    await show("f1");
    // The form was left open past midnight: Reopen goes by the day it is pressed.
    jest.useFakeTimers({ now: new Date("2027-06-10T17:00:00Z"), advanceTimers: true });
    await fireEvent.press(screen.getByText("Reopen fund"));
    await act(async () => {});
    jest.useRealTimers();
    expect(api.setFundLive).toHaveBeenCalledWith(expect.anything(), "g1", expect.objectContaining({ id: "f1" }), true, "2027-06-10");
    expect(fundSession.get().notice).toEqual({ kind: "success", text: "Fund reopened." });

    await screen.unmount();
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    await show("f1");
    await fireEvent.press(screen.getByTestId("fund-delete"));
    expect(alert.mock.calls[0].slice(0, 2)).toEqual(["Delete Retreat?", "The fund and its payment methods are removed. This can't be undone."]);
  });

  it("opens no form for a member who may not edit the fund", async () => {
    api.fundForm.mockResolvedValue(formRead({ fund: fund() }));
    await show("f1");
    expect(screen.getByText("This fund isn’t available. It may have been deleted.")).toBeTruthy();
  });

  it("opens no Add fund when only leaders may add funds", async () => {
    api.fundForm.mockResolvedValue(formRead({ stewardsCanManage: false }));
    await show();
    expect(screen.queryByLabelText("Add fund")).toBeNull();
  });
});

describe("fund form words", () => {
  it("forgets the members when the picker closes", async () => {
    personPicker.set({ title: "Who receives it?", members, nobody: false, chosen: null, choose: jest.fn() });
    await render(<PersonPicker />);
    await screen.unmount();
    expect(personPicker.get()).toBeNull();
  });

  it("names a second person after the first one's first name", () => {
    expect(formStewardNames(members[0], members[1])).toBe("Henry & Chloe Mockingham");
    expect(formStewardNames(undefined, members[1])).toBe("");
  });

  it("says a confirmed fund that has passed its last day stays retired", () => {
    const methods = [{ method: "zelle" as const, handle: "x@example.test", meta: PAYMENT_METHODS.zelle }];
    expect(confirmMessage("Linda Park", methods, true)).toBe(
      "Goes to Linda Park\n\nPayment methods\nZelle: x@example.test\n\nIt stays retired until a leader reopens it.",
    );
  });

  it("chooses the paused sentence the way the web does", () => {
    expect(pausedMessage(true, false)).toMatch(/^Members can't give to this fund until a leader chooses who receives it/);
  });
});

it("finds members whose name holds every word typed", () => {
  expect(matchingMembers(members, " chloe  mock ").map((m) => m.id)).toEqual(["p2"]);
  expect(matchingMembers(members, "").length).toBe(2);
});
