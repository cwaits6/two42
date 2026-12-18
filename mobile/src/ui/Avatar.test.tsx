import { act, fireEvent, render, screen } from "@testing-library/react-native";

import { usePhotoLink } from "@/data/photoLinks";
import { palette } from "@/theme/palette";
import { colors } from "@/theme/tokens";

import { Avatar, HouseholdPhoto } from "./Avatar";

jest.mock("@/data/photoLinks", () => ({ usePhotoLink: jest.fn() }));

const link = jest.mocked(usePhotoLink);
// The avatar is decoration beside the name it stands for, so it is hidden from screen readers.
const HIDDEN = { includeHiddenElements: true };
const STORED = "https://project.supabase.co/storage/v1/object/public/avatars/o/profiles/p/avatar.jpg";

describe("Avatar", () => {
  it("shows only initials for a person without a photo", async () => {
    link.mockReturnValue(null);
    await render(<Avatar initials="HM" photo={null} />);
    expect(screen.getByText("HM", HIDDEN)).toBeTruthy();
    expect(screen.queryByTestId("avatar-photo", HIDDEN)).toBeNull();
  });

  it("draws the initials in the token colors, or in the colors it is given", async () => {
    link.mockReturnValue(null);
    const { rerender } = await render(<Avatar initials="HM" />);
    expect(screen.getByText("HM", HIDDEN)).toHaveStyle({ color: colors.clayDeep as string });
    await rerender(<Avatar initials="HM" color={palette.dark.clayTint} textColor={palette.dark.clayDeep} />);
    expect(screen.getByText("HM", HIDDEN)).toHaveStyle({ color: palette.dark.clayDeep });
  });

  it("lays the photo over the initials once it has a link", async () => {
    link.mockReturnValue("https://signed/avatar.jpg?token=t");
    await render(<Avatar initials="HM" photo={STORED} />);
    expect(link).toHaveBeenLastCalledWith(STORED);
    expect(screen.getByText("HM", HIDDEN)).toBeTruthy();
    expect(screen.getByTestId("avatar-photo", HIDDEN)).toBeTruthy();
  });

  it("drops a photo that fails to load, leaving the initials", async () => {
    link.mockReturnValue("https://signed/avatar.jpg?token=t");
    await render(<Avatar initials="HM" photo={STORED} />);
    await act(async () => fireEvent(screen.getByTestId("avatar-photo", HIDDEN), "error", { nativeEvent: { error: "404" } }));
    expect(screen.queryByTestId("avatar-photo", HIDDEN)).toBeNull();
    expect(screen.getByText("HM", HIDDEN)).toBeTruthy();
  });
});

describe("Avatar with a name to view", () => {
  it("is a button named for the person that opens their photo full screen", async () => {
    link.mockReturnValue("https://signed/avatar.jpg?token=t");
    await render(<Avatar initials="HM" photo={STORED} viewName="Henry Mockingham" />);
    await fireEvent.press(screen.getByRole("button", { name: "View photo of Henry Mockingham" }));
    expect(screen.getByLabelText("Photo of Henry Mockingham")).toBeTruthy();
    expect(link).toHaveBeenLastCalledWith(STORED);
    await fireEvent.press(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByLabelText("Photo of Henry Mockingham")).toBeNull();
  });

  it("stays closed when a photo that went away while open comes back", async () => {
    link.mockReturnValue("https://signed/avatar.jpg?token=t");
    const { rerender } = await render(<Avatar initials="HM" photo={STORED} viewName="Henry Mockingham" />);
    await fireEvent.press(screen.getByRole("button", { name: "View photo of Henry Mockingham" }));
    await rerender(<Avatar initials="HM" photo={null} viewName="Henry Mockingham" />);
    expect(screen.queryByLabelText("Photo of Henry Mockingham")).toBeNull();
    await rerender(<Avatar initials="HM" photo={STORED} viewName="Henry Mockingham" />);
    expect(screen.getByRole("button", { name: "View photo of Henry Mockingham" })).toBeTruthy();
    expect(screen.queryByLabelText("Photo of Henry Mockingham")).toBeNull();
  });

  it("is no button for a person with initials only", async () => {
    link.mockReturnValue(null);
    await render(<Avatar initials="HM" photo={null} viewName="Henry Mockingham" />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText("HM", HIDDEN)).toBeTruthy();
  });

  it("is no button while the photo has no link, nor once it fails to load", async () => {
    link.mockReturnValue(null);
    const { rerender } = await render(<Avatar initials="HM" photo={STORED} viewName="Henry Mockingham" />);
    expect(screen.queryByRole("button")).toBeNull();
    link.mockReturnValue("https://signed/avatar.jpg?token=t");
    await rerender(<Avatar initials="HM" photo={STORED} viewName="Henry Mockingham" />);
    expect(screen.getByRole("button", { name: "View photo of Henry Mockingham" })).toBeTruthy();
    await act(async () => fireEvent(screen.getByTestId("avatar-photo", HIDDEN), "error", { nativeEvent: { error: "404" } }));
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("stays plain where no name is passed, as in a list row", async () => {
    link.mockReturnValue("https://signed/avatar.jpg?token=t");
    await render(<Avatar initials="HM" photo={STORED} />);
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("HouseholdPhoto", () => {
  const FAMILY = "https://project.supabase.co/storage/v1/object/public/avatars/o/families/f/photo.jpg";

  it("takes no space until the photo has a link", async () => {
    link.mockReturnValue(null);
    await render(<HouseholdPhoto photo={FAMILY} familyName="Mockingham" />);
    expect(link).toHaveBeenLastCalledWith(FAMILY);
    expect(screen.queryByTestId("household-photo")).toBeNull();
  });

  it("keeps the photo out of layout until it loads, then shows it as a button", async () => {
    link.mockReturnValue("https://signed/photo.jpg?token=t");
    await render(<HouseholdPhoto photo={FAMILY} familyName="Mockingham" />);
    expect(screen.getByTestId("household-photo-view", HIDDEN)).toHaveStyle({ position: "absolute", opacity: 0 });
    expect(screen.queryByLabelText("View photo of Mockingham household")).toBeNull();
    await act(async () => fireEvent(screen.getByTestId("household-photo", HIDDEN), "load", { nativeEvent: { source: {} } }));
    expect(screen.getByRole("button", { name: "View photo of Mockingham household" })).not.toHaveStyle({
      position: "absolute",
    });
  });

  it("opens the loaded photo full screen and closes it again", async () => {
    link.mockReturnValue("https://signed/photo.jpg?token=t");
    await render(<HouseholdPhoto photo={FAMILY} familyName="Mockingham" />);
    await act(async () => fireEvent(screen.getByTestId("household-photo", HIDDEN), "load", { nativeEvent: { source: {} } }));
    expect(screen.queryByTestId("photo-viewer-photo")).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "View photo of Mockingham household" }));
    expect(screen.getByLabelText("Photo of Mockingham household")).toBeTruthy();
    expect(link).toHaveBeenLastCalledWith(FAMILY);
    await fireEvent.press(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByTestId("photo-viewer-photo")).toBeNull();
  });

  it("stays closed when a photo that went away while open comes back", async () => {
    link.mockReturnValue("https://signed/photo.jpg?token=t");
    const { rerender } = await render(<HouseholdPhoto photo={FAMILY} familyName="Mockingham" />);
    await act(async () => fireEvent(screen.getByTestId("household-photo", HIDDEN), "load", { nativeEvent: { source: {} } }));
    await fireEvent.press(screen.getByRole("button", { name: "View photo of Mockingham household" }));
    await rerender(<HouseholdPhoto photo={null} familyName="Mockingham" />);
    expect(screen.queryByTestId("photo-viewer-photo")).toBeNull();
    await rerender(<HouseholdPhoto photo={FAMILY} familyName="Mockingham" />);
    expect(screen.getByTestId("household-photo", HIDDEN)).toBeTruthy();
    expect(screen.queryByTestId("photo-viewer-photo")).toBeNull();
  });

  it("shows nothing once the photo fails to load", async () => {
    link.mockReturnValue("https://signed/photo.jpg?token=t");
    await render(<HouseholdPhoto photo={FAMILY} familyName="Mockingham" />);
    await act(async () =>
      fireEvent(screen.getByTestId("household-photo", HIDDEN), "error", { nativeEvent: { error: "404" } }),
    );
    expect(screen.queryByTestId("household-photo", HIDDEN)).toBeNull();
  });
});
