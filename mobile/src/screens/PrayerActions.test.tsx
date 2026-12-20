import { fireEvent, render, screen } from "@testing-library/react-native";

import type { PrayerWallRow } from "@/data/types";
import { showActionSheet } from "@/ui/actionSheet";

import { PrayerActions } from "./PrayerActions";

jest.mock("@/ui/actionSheet", () => ({ showActionSheet: jest.fn() }));
jest.mock("@/ui/Icon", () => ({ Icon: () => null, useToolbarIcon: () => () => undefined }));

const row = (over: Partial<PrayerWallRow> = {}) =>
  ({ id: "r1", mine: false, can_moderate: false, is_answered: false, is_anonymous: false, audience: "group", ...over }) as PrayerWallRow;

function show(request: PrayerWallRow) {
  const handlers = { onToggleAnswered: jest.fn(), onDelete: jest.fn(), onReport: jest.fn() };
  return render(<PrayerActions request={request} placement="inline" {...handlers} />).then(() => handlers);
}

beforeEach(() => jest.clearAllMocks());

describe("PrayerActions", () => {
  it("offers Report request on someone else's request, even with nothing else to do", async () => {
    const handlers = await show(row());
    await fireEvent.press(screen.getByLabelText("Request actions"));
    const [options, choose] = jest.mocked(showActionSheet).mock.calls[0];
    expect(options.options).toEqual(["Report request", "Cancel"]);
    choose(0);
    expect(handlers.onReport).toHaveBeenCalled();
  });

  it("puts Report request before Delete request for whoever moderates", async () => {
    const handlers = await show(row({ can_moderate: true }));
    await fireEvent.press(screen.getByLabelText("Request actions"));
    const [options, choose] = jest.mocked(showActionSheet).mock.calls[0];
    expect(options.options).toEqual(["Report request", "Delete request", "Cancel"]);
    expect(options.destructiveButtonIndex).toBe(1);
    choose(1);
    expect(handlers.onDelete).toHaveBeenCalled();
    expect(handlers.onReport).not.toHaveBeenCalled();
  });

  it("never offers Report request on the viewer's own request", async () => {
    const handlers = await show(row({ mine: true }));
    await fireEvent.press(screen.getByLabelText("Request actions"));
    const [options, choose] = jest.mocked(showActionSheet).mock.calls[0];
    expect(options.options).not.toContain("Report request");
    choose(0);
    expect(handlers.onToggleAnswered).toHaveBeenCalled();
  });
});
