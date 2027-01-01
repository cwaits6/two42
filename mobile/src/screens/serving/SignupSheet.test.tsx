import { fireEvent, render, screen } from "@testing-library/react-native";
import { Alert } from "react-native";

import { backend } from "@/services";

import { sheetOutcome, sheetRequest } from "./sheet";
import { SignupSheet } from "./SignupSheet";

const mockBack = jest.fn();
jest.mock("expo-router", () => ({ useRouter: () => ({ back: mockBack }), useIsFocused: () => true }));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock("@/services", () => ({
  backend: { servingSignUp: jest.fn(), servingChange: jest.fn(), servingCancel: jest.fn() },
}));

const signUp = jest.mocked(backend.servingSignUp);
const change = jest.mocked(backend.servingChange);
const cancel = jest.mocked(backend.servingCancel);

const TODAY = "2026-11-04";
const common = { teamId: "t1", date: "2026-11-08", today: TODAY, userId: "me" };
const spouse = { id: "sp", name: "Chloe" };
const BOOKED = { ok: true, message: "You're signed up for Nov 8." };

beforeEach(() => {
  jest.clearAllMocks();
  sheetOutcome.set(null);
  signUp.mockResolvedValue(BOOKED);
  change.mockResolvedValue({ ok: true, message: "Saved." });
  cancel.mockResolvedValue({ ok: true, message: "Serving cancelled." });
});

describe("the sign-up sheet", () => {
  it("asks a member with a spouse on the team who is serving", async () => {
    sheetRequest.set({ ...common, kind: "signUp", spouse, extraDates: [] });
    await render(<SignupSheet />);
    expect(screen.getByText("Who's serving Nov 8?")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Me & Chloe"));
    expect(signUp).toHaveBeenCalledWith({ teamId: "t1", date: "2026-11-08", attendeeIds: ["me", "sp"], extraDates: [], today: TODAY });
    expect(sheetOutcome.get()).toEqual({ teamId: "t1", result: BOOKED });
    expect(mockBack).toHaveBeenCalled();
  });

  it("signs up the member alone on Just me", async () => {
    sheetRequest.set({ ...common, kind: "signUp", spouse, extraDates: [] });
    await render(<SignupSheet />);
    await fireEvent.press(screen.getByLabelText("Just me"));
    expect(signUp).toHaveBeenCalledWith(expect.objectContaining({ attendeeIds: ["me"] }));
  });

  it("asks a member on their own about the following weeks", async () => {
    sheetRequest.set({ ...common, kind: "signUp", spouse: null, extraDates: ["2026-11-15", "2026-11-22"] });
    await render(<SignupSheet />);
    expect(screen.getByText("Also serve Sun, Nov 15 and Sun, Nov 22?")).toBeTruthy();
    expect(screen.queryByText(/Me &/)).toBeNull();
    await fireEvent.press(screen.getByLabelText("Yes, all 3 weeks"));
    expect(signUp).toHaveBeenCalledWith(expect.objectContaining({ attendeeIds: ["me"], extraDates: ["2026-11-15", "2026-11-22"] }));
  });

  it("takes only the date on Just that date", async () => {
    sheetRequest.set({ ...common, kind: "signUp", spouse: null, extraDates: ["2026-11-15"] });
    await render(<SignupSheet />);
    await fireEvent.press(screen.getByLabelText("Just Sun, Nov 8"));
    expect(signUp).toHaveBeenCalledWith(expect.objectContaining({ extraDates: [] }));
  });

  it("asks both questions at once and sends both answers", async () => {
    sheetRequest.set({ ...common, kind: "signUp", spouse, extraDates: ["2026-11-15"] });
    await render(<SignupSheet />);
    expect(screen.getByText("Who's serving?")).toBeTruthy();
    expect(screen.getByText("Also serve Sun, Nov 15?")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Sign up"));
    expect(signUp).toHaveBeenCalledWith(expect.objectContaining({ attendeeIds: ["me", "sp"], extraDates: ["2026-11-15"] }));
  });

  it("hands a refusal to the page beneath it, in the route's words", async () => {
    const refused = { ok: false, message: "Someone just signed up for that date. Thank you anyway." };
    signUp.mockResolvedValue(refused);
    sheetRequest.set({ ...common, kind: "signUp", spouse, extraDates: [] });
    await render(<SignupSheet />);
    await fireEvent.press(screen.getByLabelText("Just me"));
    expect(sheetOutcome.get()).toEqual({ teamId: "t1", result: refused });
  });

  it("starts Change on who is serving and saves the pick", async () => {
    sheetRequest.set({ ...common, kind: "change", signupId: "s1", spouse, attendeeIds: ["me", "sp"] });
    await render(<SignupSheet />);
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(change).toHaveBeenCalledWith("s1", ["me", "sp"]);
  });

  it("cancels the date only once the alert is confirmed", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    sheetRequest.set({ ...common, kind: "change", signupId: "s1", spouse, attendeeIds: ["me"] });
    await render(<SignupSheet />);
    await fireEvent.press(screen.getByLabelText("Cancel this date"));
    expect(cancel).not.toHaveBeenCalled();
    const [title, message, buttons] = alert.mock.calls[0];
    expect(title).toBe("Cancel your serving for Sun, Nov 8?");
    expect(message).toBe("That date will open back up for someone else.");
    expect(buttons?.map((b) => b.text)).toEqual(["Keep serving", "Cancel serving"]);
    alert.mockRestore();
  });

  it("says what to do when it is opened with no date", async () => {
    sheetRequest.set(null);
    await render(<SignupSheet />);
    expect(screen.getByText("Choose a date on the team’s page to sign up.")).toBeTruthy();
  });
});
