import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";

import Give from "@/app/(member)/g/[groupId]/group/give/index";
import { ReadError } from "@/data/backend";
import { giveFunds, type GiveRead } from "@/data/giving";
import type { GroupMembership, Viewer } from "@/data/types";
import { GroupContext } from "@/member/GroupContext";
import { backend } from "@/services";
import { PAYMENT_METHODS } from "@/shared/givingMethods";

import { copyHandle, openMethodLink, openVenmo, openVenmoWebsite } from "./giveActions";
import { GiveMethod } from "./GiveMethod";

const mockPush = jest.fn();
jest.mock("expo-router", () => {
  const { Pressable, Text } = jest.requireActual("react-native");
  const Toolbar = ({ children }: { children: React.ReactNode }) => children;
  Toolbar.Button = function ToolbarButton(props: { children?: string; onPress?: () => void; accessibilityLabel?: string }) {
    return (
    <Pressable accessibilityRole="button" accessibilityLabel={props.accessibilityLabel ?? props.children} onPress={props.onPress}>
      <Text>{props.children ?? ""}</Text>
    </Pressable>
    );
  };
  return { useFocusEffect: () => {}, Stack: { Screen: () => null, Toolbar }, useRouter: () => ({ push: mockPush }) };
});
jest.mock("expo-symbols", () => ({ SymbolView: () => null }));
jest.mock("@/ui/Avatar", () => ({ Avatar: () => null }));
jest.mock("@/services", () => ({ backend: { give: jest.fn() } }));
jest.mock("./giveActions", () => ({
  openVenmo: jest.fn(),
  openVenmoWebsite: jest.fn(),
  openMethodLink: jest.fn(),
  copyHandle: jest.fn(),
}));

const give = jest.mocked(backend.give);
const venmo = jest.mocked(openVenmo);
const copy = jest.mocked(copyHandle);

const viewer = { userId: "u1", orgId: "o1", role: "member", timeZone: "America/Chicago" } as Viewer;
const group: GroupMembership = { groupId: "g1", name: "Group A", isLeader: false, permissions: [], color: "#B85C38" };

const steward = (first: string) => ({
  id: first,
  first_name: first,
  last_name: "Park",
  preferred_name: null,
  suffix: null,
  avatar_url: null,
});
const base = { description: null, steward_role: null, needs_review: false, co_steward: null };
const funds = giveFunds(
  [
    {
      ...base,
      id: "f1",
      name: "Benevolence Fund",
      description: "Helps with an unexpected need.",
      retire_on: null,
      steward_id: "Linda",
      steward_role: "Treasurer",
      steward: steward("Linda"),
      co_steward: steward("Ray"),
    },
    { ...base, id: "f2", name: "Mission Trip", retire_on: "2027-06-20", steward_id: "Ray", steward: steward("Ray") },
  ],
  [
    { fund_id: "f1", method: "venmo", custom_handle: "@linda-park", display_order: 0 },
    { fund_id: "f1", method: "paypal", custom_handle: "paypal.me/lindapark", display_order: 1 },
    { fund_id: "f2", method: "zelle", custom_handle: "ray@example.test", display_order: 0 },
  ],
);

const read = (over: Partial<GiveRead> = {}): GiveRead => ({
  funds,
  canAdd: false,
  canManageGiving: false,
  stewardsCanManage: false,
  today: "2027-06-09",
  hidden: [],
  hiddenReference: null,
  ...over,
});

async function renderGive(read: GiveRead | Promise<GiveRead>) {
  give.mockReturnValue(Promise.resolve(read));
  await render(
    <GroupContext.Provider value={{ viewer, group }}>
      <Give />
    </GroupContext.Provider>,
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  venmo.mockResolvedValue("opened");
  jest.mocked(openMethodLink).mockResolvedValue("opened");
  copy.mockResolvedValue(true);
});

describe("Give", () => {
  it("shows loading until the funds arrive", async () => {
    await renderGive(new Promise(() => {}));
    expect(screen.getByLabelText("Loading funds")).toBeTruthy();
    expect(give).toHaveBeenCalledWith(viewer, group);
  });

  it("says so when the group has no funds", async () => {
    await renderGive(read({ funds: [], canAdd: false }));
    expect(await screen.findByText("No funds yet.")).toBeTruthy();
    expect(screen.queryByLabelText("Add fund")).toBeNull();
  });

  it("shows the failure with its reference", async () => {
    await renderGive(Promise.reject(new ReadError("REF123")));
    expect(await screen.findByText("Couldn’t load funds.")).toBeTruthy();
    expect(screen.getByText("Reference: REF123")).toBeTruthy();
  });

  it("lists each fund with who it goes to and its last day, the first one open", async () => {
    await renderGive(read({ canAdd: false }));
    expect(await screen.findByText("Goes to Linda & Ray Park · Treasurer")).toBeTruthy();
    expect(screen.getByText("Through Jun 20, 2027")).toBeTruthy();
    expect(screen.getByText("Goes to Ray Park")).toBeTruthy();
    expect(screen.getByTestId("give-fund-f1").props.accessibilityState).toEqual({ expanded: true });
    expect(screen.getByTestId("give-fund-f2").props.accessibilityState).toEqual({ expanded: false });
    expect(screen.getByText("Helps with an unexpected need.")).toBeTruthy();
    expect(screen.getByText("@linda-park")).toBeTruthy();
    // The stored PayPal account already begins with the prefix.
    expect(screen.getByText("paypal.me/lindapark")).toBeTruthy();
    expect(screen.queryByText("ray@example.test")).toBeNull();
  });

  it("opens one fund at a time, and closes the open one on a second tap", async () => {
    await renderGive(read({ canAdd: false }));
    await fireEvent.press(await screen.findByTestId("give-fund-f2"));
    expect(screen.getByText("ray@example.test")).toBeTruthy();
    expect(screen.queryByText("@linda-park")).toBeNull();
    await fireEvent.press(screen.getByTestId("give-fund-f2"));
    expect(screen.queryByText("ray@example.test")).toBeNull();
  });

  it("opens Venmo with the fund's name and the checked amount", async () => {
    await renderGive(read({ canAdd: false }));
    await fireEvent.changeText(await screen.findByTestId("give-venmo-amount"), "25.5");
    await fireEvent.press(screen.getByLabelText("Open Venmo"));
    expect(venmo).toHaveBeenCalledWith("@linda-park", "Benevolence Fund", "25.50");
    expect(screen.queryByText(/Venmo didn't open/)).toBeNull();
  });

  it("opens Venmo with no amount when none is typed", async () => {
    await renderGive(read({ canAdd: false }));
    await fireEvent.press(await screen.findByLabelText("Open Venmo"));
    expect(venmo).toHaveBeenCalledWith("@linda-park", "Benevolence Fund", null);
  });

  it("opens nothing for an amount it can't read, and says what to enter", async () => {
    await renderGive(read({ canAdd: false }));
    await fireEvent.changeText(await screen.findByTestId("give-venmo-amount"), "25,50");
    expect(screen.queryByText("Enter dollars and cents, like 25 or 25.50.")).toBeNull();
    await fireEvent.press(screen.getByLabelText("Open Venmo"));
    expect(screen.getByText("Enter dollars and cents, like 25 or 25.50.")).toBeTruthy();
    expect(venmo).not.toHaveBeenCalled();
    await fireEvent.changeText(screen.getByTestId("give-venmo-amount"), "25.50");
    expect(screen.queryByText("Enter dollars and cents, like 25 or 25.50.")).toBeNull();
  });

  it("offers Venmo's website when the app doesn't open", async () => {
    venmo.mockResolvedValue("not-opened");
    await renderGive(read({ canAdd: false }));
    await fireEvent.changeText(await screen.findByTestId("give-venmo-amount"), "10");
    await fireEvent.press(screen.getByLabelText("Open Venmo"));
    expect(
      await screen.findByText("Venmo didn't open. If the app isn't on this phone, use Venmo's website instead."),
    ).toBeTruthy();
    expect(openVenmoWebsite).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByLabelText("Open Venmo's website"));
    expect(openVenmoWebsite).toHaveBeenCalledWith("@linda-park", "Benevolence Fund", "10.00");
  });

  it("says so when Venmo's website doesn't open either, until a retry opens it", async () => {
    venmo.mockResolvedValue("not-opened");
    jest.mocked(openVenmoWebsite).mockResolvedValueOnce("not-opened").mockResolvedValueOnce("opened");
    await renderGive(read({ canAdd: false }));
    await fireEvent.press(await screen.findByLabelText("Open Venmo"));
    await fireEvent.press(await screen.findByLabelText("Open Venmo's website"));
    expect(await screen.findByText("Venmo's website didn't open. Try again.")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Open Venmo's website"));
    await waitFor(() => expect(screen.queryByText("Venmo's website didn't open. Try again.")).toBeNull());
  });

  it("opens PayPal at the recipient", async () => {
    await renderGive(read({ canAdd: false }));
    await fireEvent.press(await screen.findByLabelText("Open PayPal"));
    expect(openMethodLink).toHaveBeenCalledWith(expect.objectContaining({ method: "paypal", handle: "paypal.me/lindapark" }));
  });

  it("copies a Zelle account and says where to paste it", async () => {
    await renderGive(read({ canAdd: false }));
    await fireEvent.press(await screen.findByTestId("give-fund-f2"));
    await fireEvent.press(screen.getByLabelText("Copy"));
    expect(copy).toHaveBeenCalledWith("ray@example.test");
    expect(await screen.findByText("Copied ray@example.test")).toBeTruthy();
    expect(screen.getByText("Paste it in Zelle to send.")).toBeTruthy();
  });

  it("stops saying copied when the account changes", async () => {
    const zelle = { method: "zelle", handle: "ray@example.test", meta: PAYMENT_METHODS.zelle } as const;
    await render(<GiveMethod resolved={zelle} fundName="Meals" />);
    await fireEvent.press(screen.getByLabelText("Copy"));
    expect(await screen.findByText("Copied ray@example.test")).toBeTruthy();
    await screen.rerender(<GiveMethod resolved={{ ...zelle, handle: "linda@example.test" }} fundName="Meals" />);
    expect(screen.getByText("linda@example.test")).toBeTruthy();
    expect(screen.queryByText(/^Copied/)).toBeNull();
  });

  it("says to enter the account by hand when it can't be copied", async () => {
    copy.mockResolvedValue(false);
    await renderGive(read({ canAdd: false }));
    await fireEvent.press(await screen.findByTestId("give-fund-f2"));
    await fireEvent.press(screen.getByLabelText("Copy"));
    expect(await screen.findByText("Couldn't copy ray@example.test. Enter it in Zelle yourself.")).toBeTruthy();
  });

  it("puts Add fund in the header for whoever may add one", async () => {
    await renderGive(read({ canAdd: true }));
    await fireEvent.press(await screen.findByLabelText("Add fund"));
    expect(mockPush).toHaveBeenCalledWith("/g/g1/group/give/fund");
  });

  it("has no Add fund or Edit fund for a member who may not add or edit one", async () => {
    await renderGive(read());
    await screen.findByTestId("give-fund-f1");
    expect(screen.queryByLabelText("Add fund")).toBeNull();
    expect(screen.queryByText("Edit fund")).toBeNull();
  });

  it("offers Edit fund on a fund the viewer may edit, and keeps one with no method for them", async () => {
    const editable = giveFunds(
      [{ ...base, id: "f3", name: "Retreat", retire_on: null, steward_id: "Ray", steward: steward("Ray") }],
      [],
      () => true,
    );
    await renderGive(read({ funds: editable, canAdd: true }));
    expect(await screen.findByText("Members can't give to this fund until it has a payment method.")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Edit Retreat"));
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/g/g1/group/give/fund", params: { id: "f3" } });
  });

  it("lists the funds hidden from members with their status, and opens Review or Edit", async () => {
    const hidden = [
      { id: "h1", name: "Retreat", steward_id: "p1", steward_role: null, needs_review: true, is_active: true, retire_on: null, stewardName: "Henry Park", methods: ["paypal" as const] },
      { id: "h2", name: "Baskets", steward_id: "p2", steward_role: "Coordinator", needs_review: false, is_active: false, retire_on: null, stewardName: null, methods: [] },
    ];
    await renderGive(read({ canAdd: true, canManageGiving: true, hidden }));
    expect(await screen.findByText("Hidden from members")).toBeTruthy();
    expect(screen.getByText("Needs review")).toBeTruthy();
    expect(screen.getByText("Goes to Henry Park")).toBeTruthy();
    expect(screen.getAllByText("PayPal").length).toBe(2);
    expect(screen.getByText("Retired")).toBeTruthy();
    expect(screen.getByText("Goes to someone whose name you can't see")).toBeTruthy();
    expect(screen.getByText("No payment methods")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Review Retreat"));
    expect(mockPush).toHaveBeenLastCalledWith({ pathname: "/g/g1/group/give/fund", params: { id: "h1" } });
    await fireEvent.press(screen.getByLabelText("Edit Baskets"));
    expect(mockPush).toHaveBeenLastCalledWith({ pathname: "/g/g1/group/give/fund", params: { id: "h2" } });
  });

  it("keeps the list when the hidden funds couldn't be read, and says so", async () => {
    await renderGive(read({ canAdd: true, hidden: null, hiddenReference: "REF9" }));
    expect(await screen.findByText("Couldn’t load hidden funds.")).toBeTruthy();
    expect(screen.getByText("Reference: REF9")).toBeTruthy();
    expect(screen.getByTestId("give-fund-f1")).toBeTruthy();
  });

  it("waits for the hidden funds before saying the group has none", async () => {
    await renderGive(read({ funds: [], canAdd: true, hidden: [{ id: "h1", name: "Retreat", steward_id: null, steward_role: null, needs_review: false, is_active: true, retire_on: null, stewardName: null, methods: [] }] }));
    expect(await screen.findByText("Needs a recipient")).toBeTruthy();
    expect(screen.queryByText("No funds yet.")).toBeNull();
  });
});
