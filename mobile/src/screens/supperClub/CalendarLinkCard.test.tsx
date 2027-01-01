import { fireEvent, render, screen } from "@testing-library/react-native";
import * as Clipboard from "expo-clipboard";
import { act } from "react";
import { Alert, Linking, Platform, Share } from "react-native";

import { logError, logInfo, logWarn } from "@/log";
import { backend } from "@/services";

import { CalendarLinkCard } from "./CalendarLinkCard";
import { supperSession } from "./supperSession";

jest.mock("expo-clipboard", () => ({ setStringAsync: jest.fn(async () => true) }));
jest.mock("@/services", () => ({ backend: { supperFeedLink: jest.fn() } }));

const feedLink = jest.mocked(backend.supperFeedLink);
const TOKEN = "s3cr3t-token";
const URL = `https://two42.example/api/supper-club/feed.ics?token=${TOKEN}`;

let written: jest.SpyInstance[];

beforeEach(() => {
  jest.clearAllMocks();
  supperSession.say(null);
  feedLink.mockResolvedValue({ ok: true, url: URL });
  written = (["log", "info", "warn", "error"] as const).map((level) => jest.spyOn(console, level).mockImplementation(() => {}));
});
afterEach(() => jest.restoreAllMocks());

// `@/log` is mocked for every unit test, so its calls are read too. JSON drops an Error's message.
const everythingLogged = () =>
  JSON.stringify(
    [...written, jest.mocked(logWarn), jest.mocked(logError), jest.mocked(logInfo)].flatMap((fn) => fn.mock.calls),
    (_, value: unknown) => (value instanceof Error ? `${value.name}: ${value.message}` : value),
  );

describe("the calendar link card", () => {
  it("makes the link and hands it to the calendar app as a subscription", async () => {
    const open = jest.spyOn(Linking, "openURL").mockImplementation(async () => {});
    await render(<CalendarLinkCard hasLink={false} />);
    await fireEvent.press(screen.getByLabelText("Get calendar link"));
    await fireEvent.press(await screen.findByLabelText("Open in calendar app"));
    expect(open).toHaveBeenCalledWith(`webcal://two42.example/api/supper-club/feed.ics?token=${TOKEN}`);
    expect(screen.getByLabelText("Reset link")).toBeTruthy();
    expect(everythingLogged()).not.toContain(TOKEN);
  });

  it("logs a link that would not open without the link", async () => {
    jest.spyOn(Linking, "openURL").mockRejectedValue(new Error(`Could not open ${URL}`));
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    await render(<CalendarLinkCard hasLink={false} />);
    await fireEvent.press(screen.getByLabelText("Get calendar link"));
    await fireEvent.press(await screen.findByLabelText("Open in calendar app"));
    expect(alert).toHaveBeenCalledWith("Couldn’t open your calendar", "Try again.", undefined, { cancelable: true });
    expect(everythingLogged()).not.toContain(TOKEN);
    expect(JSON.stringify(alert.mock.calls)).not.toContain(TOKEN);
  });

  it("offers only Reset once a later read says the member has a link", async () => {
    const view = await render(<CalendarLinkCard hasLink={false} />);
    await view.rerender(<CalendarLinkCard hasLink />);
    expect(screen.queryByLabelText("Get calendar link")).toBeNull();
    expect(screen.getByLabelText("Reset link")).toBeTruthy();
  });

  it("offers only Reset to someone who already has a link, and asks before it ends the old one", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    await render(<CalendarLinkCard hasLink />);
    expect(screen.queryByLabelText("Get calendar link")).toBeNull();
    await fireEvent.press(screen.getByLabelText("Reset link"));
    expect(feedLink).not.toHaveBeenCalled();
    const [title, , buttons] = alert.mock.calls[0];
    expect(title).toBe("Reset your calendar link?");
    await act(async () => buttons?.[1].onPress?.());
    expect(feedLink).toHaveBeenCalledTimes(1);
    expect(supperSession.get().notice).toEqual({ kind: "success", text: "New link made. Add it to your calendar app." });
    expect(await screen.findByLabelText("Open in calendar app")).toBeTruthy();
  });

  it("stops offering the link it holds when a reset fails, since the reset may have gone through", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    await render(<CalendarLinkCard hasLink={false} />);
    await fireEvent.press(screen.getByLabelText("Get calendar link"));
    expect(await screen.findByLabelText("Open in calendar app")).toBeTruthy();
    feedLink.mockResolvedValue({ ok: false, message: "Couldn't make the link. Try again." });
    await fireEvent.press(screen.getByLabelText("Reset link"));
    await act(async () => alert.mock.calls[0][2]?.[1].onPress?.());
    expect(supperSession.get().notice).toEqual({ kind: "error", text: "Couldn't make the link. Try again." });
    expect(screen.queryByLabelText("Open in calendar app")).toBeNull();
    expect(screen.queryByLabelText("Add on another device")).toBeNull();
    expect(screen.getByLabelText("Reset link")).toBeTruthy();
  });

  it("shares the link as the message where the share sheet takes no url", async () => {
    const share = jest.spyOn(Share, "share").mockResolvedValue({ action: "sharedAction", activityType: undefined });
    const os = jest.replaceProperty(Platform, "OS", "android");
    await render(<CalendarLinkCard hasLink={false} />);
    await fireEvent.press(screen.getByLabelText("Get calendar link"));
    await fireEvent.press(await screen.findByLabelText("Add on another device"));
    expect(share).toHaveBeenCalledWith({ message: URL });
    os.restore();
  });

  it("tells the member when the link could not be shared, without the link", async () => {
    jest.spyOn(Share, "share").mockRejectedValue(new Error(`Could not share ${URL}`));
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    await render(<CalendarLinkCard hasLink={false} />);
    await fireEvent.press(screen.getByLabelText("Get calendar link"));
    await fireEvent.press(await screen.findByLabelText("Add on another device"));
    expect(alert).toHaveBeenCalledWith("Couldn’t share your calendar link", "Try again.", undefined, { cancelable: true });
    expect(everythingLogged()).not.toContain(TOKEN);
  });

  it("says why no link was made", async () => {
    feedLink.mockResolvedValue({ ok: false, message: "Couldn't make the link. Try again." });
    await render(<CalendarLinkCard hasLink={false} />);
    await fireEvent.press(screen.getByLabelText("Get calendar link"));
    expect(supperSession.get().notice).toEqual({ kind: "error", text: "Couldn't make the link. Try again." });
    expect(screen.queryByLabelText("Open in calendar app")).toBeNull();
  });
});

describe("the calendar link card on Android, when no app opens the link", () => {
  const TITLE = "No calendar app opened the link";
  const NEW_URL = `${URL}-2`;
  let alert: jest.SpyInstance;
  let share: jest.SpyInstance;
  let open: jest.SpyInstance;

  beforeEach(async () => {
    // restoreAllMocks, after each test, puts the phone back too.
    jest.replaceProperty(Platform, "OS", "android");
    jest.mocked(Clipboard.setStringAsync).mockResolvedValue(true);
    alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    share = jest.spyOn(Share, "share").mockResolvedValue({ action: "sharedAction", activityType: undefined });
    open = jest.spyOn(Linking, "openURL").mockRejectedValue(new Error(`Could not open URL '${URL}'`));
    await render(<CalendarLinkCard hasLink={false} />);
    await fireEvent.press(screen.getByLabelText("Get calendar link"));
    await fireEvent.press(await screen.findByLabelText("Open in calendar app"));
    expect(await screen.findByText(TITLE)).toBeTruthy();
  });

  const reset = async () => {
    await fireEvent.press(screen.getByLabelText("Reset link"));
    await act(async () => alert.mock.calls.at(-1)?.[2]?.[1].onPress?.());
  };

  it("shows the message in the card, with the same link to copy and share", async () => {
    expect(open.mock.calls).toEqual([[URL.replace("https:", "webcal:")]]);
    expect(alert).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByLabelText("Copy link"));
    expect(jest.mocked(Clipboard.setStringAsync).mock.calls[0][0]).toBe(URL);
    expect(await screen.findByLabelText("Link copied")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Share link"));
    expect(share).toHaveBeenCalledWith({ message: URL });
    expect(screen.getByLabelText("Add on another device")).toBeTruthy();
    expect(feedLink).toHaveBeenCalledTimes(1);
    expect(everythingLogged()).not.toContain(TOKEN);
  });

  it("gives the new link after a reset, and reads Copy link again", async () => {
    await fireEvent.press(screen.getByLabelText("Copy link"));
    expect(await screen.findByLabelText("Link copied")).toBeTruthy();
    feedLink.mockResolvedValue({ ok: true, url: NEW_URL });
    await reset();
    expect(screen.queryByLabelText("Link copied")).toBeNull();
    await fireEvent.press(screen.getByLabelText("Copy link"));
    expect(jest.mocked(Clipboard.setStringAsync).mock.calls.at(-1)?.[0]).toBe(NEW_URL);
    await fireEvent.press(screen.getByLabelText("Share link"));
    expect(share).toHaveBeenLastCalledWith({ message: NEW_URL });
  });

  it("goes away with the old link when a reset fails, and stays away once a later one works", async () => {
    feedLink.mockResolvedValue({ ok: false, message: "Couldn't make the link. Try again." });
    await reset();
    expect(supperSession.get().notice).toEqual({ kind: "error", text: "Couldn't make the link. Try again." });
    expect(screen.queryByText(TITLE)).toBeNull();
    expect(screen.queryByLabelText("Copy link")).toBeNull();
    expect(screen.queryByLabelText("Share link")).toBeNull();
    feedLink.mockResolvedValue({ ok: true, url: NEW_URL });
    await reset();
    expect(screen.getByLabelText("Open in calendar app")).toBeTruthy();
    expect(screen.queryByText(TITLE)).toBeNull();
  });

  it("goes away when a calendar app opens the link on another try", async () => {
    open.mockResolvedValue(undefined);
    await fireEvent.press(screen.getByLabelText("Open in calendar app"));
    expect(screen.queryByText(TITLE)).toBeNull();
  });
});
