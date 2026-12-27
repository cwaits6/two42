import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { useState } from "react";
import { Alert } from "react-native";

import { cropToJpeg, pickPhoto, type CroppedPhoto } from "@/screens/pickPhoto";
import { coverDraftOf, type Cover, type CoverDraft } from "@/shared/coverPhoto";

import { CoverPhotoField } from "./CoverPhotoField";

jest.mock("@/data/photoLinks", () => ({ usePhotoLink: (stored: string | null) => (stored ? `signed:${stored}` : null) }));
jest.mock("@/screens/pickPhoto", () => ({ pickPhoto: jest.fn(), cropToJpeg: jest.fn() }));
jest.mock("@/log", () => ({ logError: jest.fn(() => "ref-1") }));

const pick = jest.mocked(pickPhoto);
const crop = jest.mocked(cropToJpeg);
const cropped: CroppedPhoto = { uri: "file:///cropped.jpg", jpeg: new ArrayBuffer(4) };
const landscape = { uri: "file:///l.jpg", width: 1600, height: 900 };
const upright = { uri: "file:///u.jpg", width: 900, height: 1200 };
const stored: Cover = { url: "stored", shape: "card", description: "An invitation" };

const picking = jest.fn();
const changed = jest.fn((_next: CoverDraft<CroppedPhoto>) => {});
const last = () => changed.mock.lastCall?.[0];
function Form({ from }: { from: Cover | null }) {
  const [value, setValue] = useState(() => coverDraftOf<CroppedPhoto>(from));
  return (
    <CoverPhotoField
      value={value}
      onChange={(next) => {
        changed(next);
        setValue(next);
      }}
      stored={from}
      disabled={false}
      onPicking={picking}
    />
  );
}
const press = async (name: string) => {
  await fireEvent.press(screen.getByRole("button", { name }));
  await act(async () => {});
};

beforeEach(() => {
  jest.clearAllMocks();
  pick.mockResolvedValue(landscape);
  crop.mockResolvedValue(cropped);
});

describe("the crop step", () => {
  it("starts on Wide for a landscape photo, and saves that shape", async () => {
    await render(<Form from={null} />);
    await press("Add cover photo");
    expect(screen.getByTestId("cover-crop-wide")).toHaveStyle({ width: 288, height: 162 });
    expect(screen.getByRole("tab", { name: "Wide" })).toBeSelected();
    await press("Save photo");
    const [, area, size, limit] = crop.mock.calls[0];
    expect(area).toEqual({ sx: 0, sy: 0, width: 1600, height: 900 });
    expect(size).toEqual({ width: 1200, height: 675 });
    expect(limit).toBe(1048576);
    expect(last()).toEqual({ photo: { picked: cropped, shape: "wide" }, description: "" });
    expect(screen.queryByTestId("cover-crop")).toBeNull();
  });

  it("starts on Card for an upright photo", async () => {
    pick.mockResolvedValue(upright);
    await render(<Form from={null} />);
    await press("Add cover photo");
    expect(screen.getByTestId("cover-crop-card")).toHaveStyle({ width: 240, height: 336 });
  });

  it("follows a changed shape, starting the crop over", async () => {
    await render(<Form from={null} />);
    await press("Add cover photo");
    const run = (actionName: string) => fireEvent(screen.getByLabelText("Photo position"), "accessibilityAction", { nativeEvent: { actionName } });
    await run("increment");
    expect(screen.getByLabelText("Photo position").props.accessibilityValue).toEqual({ text: "Zoom 125%" });
    await fireEvent.press(screen.getByRole("tab", { name: "Card" }));
    expect(screen.getByTestId("cover-crop-card")).toBeTruthy();
    expect(screen.getByLabelText("Photo position").props.accessibilityValue).toEqual({ text: "Zoom 100%" });
    await press("Save photo");
    const [, area, size] = crop.mock.calls[0];
    expect(area.width / area.height).toBeCloseTo(5 / 7);
    expect(size.width / size.height).toBeCloseTo(5 / 7, 2);
    expect(last()?.photo).toEqual({ picked: cropped, shape: "card" });
  });

  it("moves and zooms from VoiceOver's actions, and never past the photo's edge", async () => {
    await render(<Form from={null} />);
    await press("Add cover photo");
    const frame = () => screen.getByLabelText("Photo position");
    const run = (actionName: string) => fireEvent(frame(), "accessibilityAction", { nativeEvent: { actionName } });
    expect(frame().props.accessibilityActions.map((a: { label?: string }) => a.label).filter(Boolean)).toEqual(["Move left", "Move right", "Move up", "Move down"]);
    await run("right");
    expect(screen.getByTestId("cover-crop-photo", { includeHiddenElements: true })).toHaveStyle({ left: 0 });
    for (let i = 0; i < 4; i += 1) await run("increment");
    await run("left");
    expect(screen.getByTestId("cover-crop-photo", { includeHiddenElements: true })).toHaveStyle({ left: -144 - 32, width: 576 });
  });

  it("stays open with the error when the photo can't be cropped, and Cancel changes nothing", async () => {
    crop.mockRejectedValue(new Error("no"));
    await render(<Form from={null} />);
    await press("Add cover photo");
    await press("Save photo");
    expect(screen.getByText("Couldn’t upload the photo. Try again.")).toBeTruthy();
    await press("Cancel");
    expect(changed).not.toHaveBeenCalled();
  });
});

describe("the field", () => {
  it("offers only Add without a photo", async () => {
    await render(<Form from={null} />);
    expect(screen.queryByRole("button", { name: "Remove cover photo" })).toBeNull();
    expect(screen.queryByLabelText("Photo description")).toBeNull();
  });

  it("keeps the description through a change, and clears it with the photo", async () => {
    await render(<Form from={stored} />);
    expect(screen.getByTestId("cover-preview-card", { includeHiddenElements: true })).toBeTruthy();
    expect(screen.getByLabelText("Photo description").props.maxLength).toBe(300);
    expect(screen.getByText("Optional. For people who use a screen reader.")).toBeTruthy();
    await press("Change cover photo");
    await press("Save photo");
    expect(last()).toEqual({ photo: { picked: cropped, shape: "wide" }, description: "An invitation" });
    await press("Remove cover photo");
    expect(last()).toEqual({ photo: "none", description: "" });
    expect(screen.getByRole("button", { name: "Add cover photo" })).toBeTruthy();
  });

  it("reads the description for the preview, and has VoiceOver skip a preview without one", async () => {
    await render(<Form from={stored} />);
    expect(screen.getByRole("image", { name: "An invitation" })).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText("Photo description"), " ");
    expect(screen.queryByTestId("cover-preview-card")).toBeNull();
    expect(screen.getByTestId("cover-preview-card", { includeHiddenElements: true }).props.accessible).toBe(false);
  });

  it("does nothing when no photo is picked, and says when one can't be read", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    pick.mockResolvedValue(null);
    await render(<Form from={null} />);
    await press("Add cover photo");
    expect(picking.mock.calls).toEqual([[true], [false]]);
    expect(screen.queryByTestId("cover-crop")).toBeNull();
    expect(alert).not.toHaveBeenCalled();
    pick.mockRejectedValue(new Error("no"));
    await press("Add cover photo");
    expect(alert).toHaveBeenCalledWith("Couldn’t upload the photo. Try again.");
  });
});
