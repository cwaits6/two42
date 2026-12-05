import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";

import Give from "@/app/(member)/g/[groupId]/group/give/index";
import { ReadError } from "@/data/backend";
import { giveFunds, type GiveRead } from "@/data/giving";
import type { GroupMembership, Viewer } from "@/data/types";
import { GroupContext } from "@/member/GroupContext";
import { backend } from "@/services";
import { PAYMENT_METHODS } from "@/shared/givingMethods";
import { openWeb } from "@/shared/openWeb";

import { copyHandle, openMethodLink, openVenmo, openVenmoWebsite } from "./giveActions";
import { GiveMethod } from "./GiveMethod";

jest.mock("expo-router", () => ({ Stack: { Screen: () => null } }));
jest.mock("expo-symbols", () => ({ SymbolView: () => null }));
jest.mock("@/ui/Avatar", () => ({ Avatar: () => null }));
jest.mock("@/services", () => ({ backend: { give: jest.fn() } }));
jest.mock("@/shared/openWeb", () => ({ openWeb: jest.fn() }));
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
    await renderGive({ funds: [], canAdd: false });
    expect(await screen.findByText("No funds yet.")).toBeTruthy();
    expect(screen.queryByTestId("give-manage")).toBeNull();
  });

  it("shows the failure with its reference", async () => {
    await renderGive(Promise.reject(new ReadError("REF123")));
    expect(await screen.findByText("Couldn’t load funds.")).toBeTruthy();
    expect(screen.getByText("Reference: REF123")).toBeTruthy();
  });

  it("lists each fund with who it goes to and its last day, the first one open", async () => {
    await renderGive({ funds, canAdd: false });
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
    await renderGive({ funds, canAdd: false });
    await fireEvent.press(await screen.findByTestId("give-fund-f2"));
    expect(screen.getByText("ray@example.test")).toBeTruthy();
    expect(screen.queryByText("@linda-park")).toBeNull();
    await fireEvent.press(screen.getByTestId("give-fund-f2"));
    expect(screen.queryByText("ray@example.test")).toBeNull();
  });

  it("opens Venmo with the fund's name and the checked amount", async () => {
    await renderGive({ funds, canAdd: false });
    await fireEvent.changeText(await screen.findByTestId("give-venmo-amount"), "25.5");
    await fireEvent.press(screen.getByLabelText("Open Venmo"));
    expect(venmo).toHaveBeenCalledWith("@linda-park", "Benevolence Fund", "25.50");
    expect(screen.queryByText(/Venmo didn't open/)).toBeNull();
  });

  it("opens Venmo with no amount when none is typed", async () => {
    await renderGive({ funds, canAdd: false });
    await fireEvent.press(await screen.findByLabelText("Open Venmo"));
    expect(venmo).toHaveBeenCalledWith("@linda-park", "Benevolence Fund", null);
  });

  it("opens nothing for an amount it can't read, and says what to enter", async () => {
    await renderGive({ funds, canAdd: false });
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
    await renderGive({ funds, canAdd: false });
    await fireEvent.changeText(await screen.findByTestId("give-venmo-amount"), "10");
    await fireEvent.press(screen.getByLabelText("Open Venmo"));
    expect(
      await screen.findByText("Venmo didn't open. If the app isn't on this phone, use Venmo's website instead."),
    ).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Open Venmo's website"));
    expect(openVenmoWebsite).toHaveBeenCalledWith("@linda-park", "Benevolence Fund", "10.00");
  });

  it("says so when Venmo's website doesn't open either, until a retry opens it", async () => {
    venmo.mockResolvedValue("not-opened");
    jest.mocked(openVenmoWebsite).mockResolvedValueOnce("not-opened").mockResolvedValueOnce("opened");
    await renderGive({ funds, canAdd: false });
    await fireEvent.press(await screen.findByLabelText("Open Venmo"));
    await fireEvent.press(await screen.findByLabelText("Open Venmo's website"));
    expect(await screen.findByText("Venmo's website didn't open. Try again.")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Open Venmo's website"));
    await waitFor(() => expect(screen.queryByText("Venmo's website didn't open. Try again.")).toBeNull());
  });

  it("opens PayPal at the recipient", async () => {
    await renderGive({ funds, canAdd: false });
    await fireEvent.press(await screen.findByLabelText("Open PayPal"));
    expect(openMethodLink).toHaveBeenCalledWith(expect.objectContaining({ method: "paypal", handle: "paypal.me/lindapark" }));
  });

  it("copies a Zelle account and says where to paste it", async () => {
    await renderGive({ funds, canAdd: false });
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
    await renderGive({ funds, canAdd: false });
    await fireEvent.press(await screen.findByTestId("give-fund-f2"));
    await fireEvent.press(screen.getByLabelText("Copy"));
    expect(await screen.findByText("Couldn't copy ray@example.test. Enter it in Zelle yourself.")).toBeTruthy();
  });

  it("sends whoever may add a fund to the web for it", async () => {
    await renderGive({ funds, canAdd: true });
    await fireEvent.press(await screen.findByLabelText("Manage funds, On the web"));
    expect(openWeb).toHaveBeenCalledWith("/g/g1/give");
  });

  it("has no way to manage funds for a member who may not add one", async () => {
    await renderGive({ funds, canAdd: false });
    await screen.findByTestId("give-fund-f1");
    expect(screen.queryByTestId("give-manage")).toBeNull();
  });
});
