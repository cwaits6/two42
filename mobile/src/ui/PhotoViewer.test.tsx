import { fireEvent, render, screen } from "@testing-library/react-native";

import { usePhotoLink } from "@/data/photoLinks";

import { PhotoViewer } from "./PhotoViewer";

jest.mock("@/data/photoLinks", () => ({ usePhotoLink: jest.fn() }));

const link = jest.mocked(usePhotoLink);
const ONE = { stored: "https://project.supabase.co/storage/v1/object/public/avatars/o/profiles/p/avatar.jpg", label: "Photo of Henry Mockingham" };
const TWO = { stored: "https://project.supabase.co/storage/v1/object/public/avatars/o/families/f/photo.jpg", label: "Photo of Mockingham household" };

describe("PhotoViewer", () => {
  beforeEach(() => link.mockReset().mockImplementation((stored) => (stored ? `signed:${stored}` : null)));

  it("renders nothing while it is not visible", async () => {
    await render(<PhotoViewer photos={[ONE]} visible={false} onClose={jest.fn()} />);
    expect(screen.queryByTestId("photo-viewer-photo")).toBeNull();
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
  });

  it("shows the stored photo through its signed link, labeled for a screen reader", async () => {
    await render(<PhotoViewer photos={[ONE]} visible onClose={jest.fn()} />);
    expect(link).toHaveBeenLastCalledWith(ONE.stored);
    expect(screen.getByLabelText("Photo of Henry Mockingham").props.source).toEqual([{ uri: `signed:${ONE.stored}` }]);
  });

  it("shows a photo that has its own link without caching it or asking for a stored one", async () => {
    await render(<PhotoViewer photos={[{ link: "https://signed/0", label: "Photo 1" }]} visible onClose={jest.fn()} />);
    const photo = screen.getByLabelText("Photo 1");
    expect(photo.props.source).toEqual([{ uri: "https://signed/0" }]);
    expect(photo.props.cachePolicy).toBe("none");
    expect(link.mock.calls.every(([stored]) => stored === undefined)).toBe(true);
  });

  it("waits with a spinner until a photo with its own link has loaded", async () => {
    await render(<PhotoViewer photos={[{ link: "https://signed/0", label: "Photo 1" }]} visible onClose={jest.fn()} />);
    expect(screen.getByLabelText("Loading photo")).toBeTruthy();
    await fireEvent(screen.getByTestId("photo-viewer-photo"), "load", { nativeEvent: { source: { width: 4, height: 3 } } });
    expect(screen.queryByLabelText("Loading photo")).toBeNull();
    expect(screen.getByLabelText("Photo 1")).toBeTruthy();
  });

  it("says when a photo with its own link can't be loaded, and still steps to the next", async () => {
    const photos = [{ link: "https://signed/0", label: "Photo 1" }, { link: "https://signed/1", label: "Photo 2" }];
    await render(<PhotoViewer photos={photos} visible onClose={jest.fn()} />);
    await fireEvent(screen.getByTestId("photo-viewer-photo"), "error", { nativeEvent: { error: "expired" } });
    expect(screen.getByText("This photo isn't available.")).toBeTruthy();
    expect(screen.queryByLabelText("Loading photo")).toBeNull();
    expect(screen.queryByLabelText("Photo 1")).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Next photo" }));
    expect(screen.queryByText("This photo isn't available.")).toBeNull();
    expect(screen.getByLabelText("Photo 2")).toBeTruthy();
  });

  it("closes from a labeled Close button at least 44 points across", async () => {
    const onClose = jest.fn();
    await render(<PhotoViewer photos={[ONE]} visible onClose={onClose} />);
    const close = screen.getByRole("button", { name: "Close" });
    expect(close).toHaveStyle({ width: 44, height: 44 });
    await fireEvent.press(close);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes on the screen reader's escape gesture", async () => {
    const onClose = jest.fn();
    await render(<PhotoViewer photos={[ONE]} visible onClose={onClose} />);
    await fireEvent(screen.getByTestId("photo-viewer"), "accessibilityEscape");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("waits with a spinner while the photo has no link", async () => {
    link.mockReturnValue(null);
    await render(<PhotoViewer photos={[ONE]} visible onClose={jest.fn()} />);
    expect(screen.queryByTestId("photo-viewer-photo")).toBeNull();
    expect(screen.getByLabelText("Loading photo")).toBeTruthy();
  });

  it("starts at the given photo and steps through a list, with no steps for one photo", async () => {
    const { rerender } = await render(<PhotoViewer photos={[ONE, TWO]} startIndex={1} visible onClose={jest.fn()} />);
    expect(screen.getByLabelText("Photo of Mockingham household")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Next photo" })).toBeDisabled();
    await fireEvent.press(screen.getByRole("button", { name: "Previous photo" }));
    expect(screen.getByLabelText("Photo of Henry Mockingham")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Previous photo" })).toBeDisabled();
    await rerender(<PhotoViewer photos={[ONE]} visible onClose={jest.fn()} />);
    expect(screen.queryByRole("button", { name: "Next photo" })).toBeNull();
  });

  it("shows the last photo left when the list gets shorter under it", async () => {
    const { rerender } = await render(<PhotoViewer photos={[ONE, TWO]} startIndex={1} visible onClose={jest.fn()} />);
    await rerender(<PhotoViewer photos={[ONE]} visible onClose={jest.fn()} />);
    expect(screen.getByLabelText("Photo of Henry Mockingham")).toBeTruthy();
  });
});
