import { fireEvent, render, screen } from "@testing-library/react-native";

import { usePhotoLinkState } from "@/data/photoLinks";
import type { Event } from "@/data/types";
import { EventRow } from "@/screens/EventRow";
import type { Cover } from "@/shared/coverPhoto";
import { CoverThumb } from "@/ui/CoverThumb";

import { CoverPhoto } from "./CoverPhoto";
import { ListRow } from "./ListRow";

jest.mock("@/data/photoLinks", () => ({ usePhotoLinkState: jest.fn(), usePhotoLink: (stored: string) => `signed:${stored}` }));
jest.mock("expo-symbols", () => ({ SymbolView: () => null }));
jest.mock("@/services", () => ({ backend: {} }));

const link = jest.mocked(usePhotoLinkState);
const WORDS = "A red canoe on a lake";
const wide: Cover = { url: "stored-wide", shape: "wide", description: WORDS };
const card: Cover = { url: "stored-card", shape: "card", description: null };

beforeEach(() => link.mockImplementation((stored) => (stored ? `signed:${stored}` : null)));

describe("on the event's page", () => {
  it("shows whole in its own shape, across the page", async () => {
    await render(<CoverPhoto cover={wide} />);
    expect(screen.getByTestId("cover-photo")).toHaveStyle({ width: "100%", aspectRatio: 16 / 9 });
    expect(screen.getByLabelText(WORDS).props.contentFit).toBe("contain");
    await screen.unmount();
    await render(<CoverPhoto cover={card} />);
    expect(screen.getByTestId("cover-photo")).toHaveStyle({ width: "100%", aspectRatio: 5 / 7 });
  });

  it("opens larger from a control with its own name, and closes", async () => {
    await render(<CoverPhoto cover={wide} />);
    await fireEvent.press(screen.getByRole("button", { name: "View cover photo" }));
    expect(screen.getByTestId("photo-viewer-photo").props.accessibilityLabel).toBe(WORDS);
    await fireEvent.press(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByTestId("photo-viewer")).toBeNull();
  });

  it("is skipped by VoiceOver without a description, there and larger", async () => {
    await render(<CoverPhoto cover={card} />);
    expect(screen.queryByTestId("cover-photo-image")).toBeNull();
    expect(screen.getByTestId("cover-photo-image", { includeHiddenElements: true }).props.accessible).toBe(false);
    await fireEvent.press(screen.getByRole("button", { name: "View cover photo" }));
    expect(screen.queryByTestId("photo-viewer-photo")).toBeNull();
    expect(screen.getByTestId("photo-viewer-photo", { includeHiddenElements: true }).props.accessibilityLabel).toBeUndefined();
  });

  it("holds its place while the photo is signed, and takes none when it can't be shown", async () => {
    link.mockReturnValue(undefined);
    await render(<CoverPhoto cover={wide} />);
    expect(screen.getByTestId("cover-photo")).toHaveStyle({ aspectRatio: 16 / 9 });
    expect(screen.queryByRole("button")).toBeNull();
    link.mockReturnValue(null);
    await screen.rerender(<CoverPhoto cover={wide} />);
    expect(screen.queryByTestId("cover-photo")).toBeNull();
  });
});

const hidden = { includeHiddenElements: true };

describe("small, on a row", () => {
  it("is a square cut from the middle for Wide, and the whole 5 by 7 for Card, at one height", async () => {
    await render(<CoverThumb cover={wide} />);
    expect(screen.getByTestId("cover-thumb-wide", hidden)).toHaveStyle({ width: 44, height: 44 });
    await screen.unmount();
    await render(<CoverThumb cover={card} />);
    expect(screen.getByTestId("cover-thumb-card", hidden)).toHaveStyle({ width: 44 * (5 / 7), height: 44 });
  });

  const event = {
    id: "e1",
    title: "Canoe Trip",
    location: "Sample Lake",
    start_time: "2027-03-04T14:00:00.000Z",
    series_id: null,
    cover_photo_url: "u",
    cover_photo_shape: "wide",
    cover_photo_description: WORDS,
  } as Event;
  const plain = { ...event, cover_photo_url: null, cover_photo_shape: null, cover_photo_description: null };
  const undescribed = { ...event, cover_photo_description: null };
  const row = (shown: Event) => <ListRow event={shown} zone="America/New_York" onPress={jest.fn()} reply={null} viewerId="u1" />;

  it("shows in List view, its description read with the row", async () => {
    await render(row(event));
    expect(screen.getByTestId("cover-thumb-wide", hidden)).toBeTruthy();
    expect(screen.getByRole("button").props.accessibilityLabel).toBe(`Canoe Trip, 9:00 AM · Sample Lake, ${WORDS}`);
  });

  it("leaves a row's own words alone without a description, and the row as it was without a photo", async () => {
    await render(row(undescribed));
    expect(screen.getByTestId("cover-thumb-wide", hidden)).toBeTruthy();
    expect(screen.getByRole("button").props.accessibilityLabel).toBeUndefined();
    await screen.rerender(row(plain));
    expect(screen.queryByTestId("cover-thumb-wide", hidden)).toBeNull();
  });

  it("shows on a Home row and not in Week or Month, which don't ask for it", async () => {
    await render(<EventRow event={event} zone="America/New_York" groupName="Group B" onPress={jest.fn()} showCover />);
    expect(screen.getByTestId("cover-thumb-wide", hidden)).toBeTruthy();
    expect(screen.getByRole("button").props.accessibilityLabel).toBe(`THU 4, Canoe Trip, Group B · 9:00 AM · Sample Lake, ${WORDS}`);
    await screen.rerender(<EventRow event={event} zone="America/New_York" onPress={jest.fn()} />);
    expect(screen.queryByTestId("cover-thumb-wide", hidden)).toBeNull();
    expect(screen.getByRole("button").props.accessibilityLabel).toBeUndefined();
  });
});
