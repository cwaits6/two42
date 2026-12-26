import { fireEvent, render, screen } from "@testing-library/react-native";
import { Linking } from "react-native";

import { GettingThere } from "./GettingThere";

const ann = { id: "p1", first_name: "Ann", last_name: "Sampleton", preferred_name: null, suffix: null };
const none = { parking: null, entrance: null, accessibility: null, contact: null, phone: null };

describe("Getting there", () => {
  it("shows only the fields that have a value, in order", async () => {
    await render(<GettingThere there={{ ...none, parking: "Lot B", accessibility: "Ramp at the side door" }} />);
    expect(screen.getByText("Getting there")).toBeTruthy();
    expect(screen.getByText("PARKING")).toBeTruthy();
    expect(screen.getByText("Lot B")).toBeTruthy();
    expect(screen.queryByText("ENTRANCE")).toBeNull();
    expect(screen.getByText("Ramp at the side door")).toBeTruthy();
    expect(screen.queryByText("CONTACT ON THE DAY")).toBeNull();
  });

  it.each([null, none, { ...none, parking: "  " }])("shows nothing when no field has a value", async (there) => {
    await render(<GettingThere there={there} />);
    expect(screen.toJSON()).toBeNull();
  });

  it("names the contact, with no number and no way to reach them until the number is given", async () => {
    await render(<GettingThere there={{ ...none, contact: ann }} />);
    expect(screen.getByText("CONTACT ON THE DAY")).toBeTruthy();
    expect(screen.getByText("Ann Sampleton")).toBeTruthy();
    expect(screen.queryByTestId("getting-there-phone")).toBeNull();
    expect(screen.queryByLabelText("Call")).toBeNull();
    expect(screen.queryByLabelText("Text")).toBeNull();
  });

  it("shows the number it is given, and calls and texts it", async () => {
    const open = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined);
    await render(<GettingThere there={{ ...none, contact: ann, phone: "+1 (555) 555-0142" }} />);
    expect(screen.getByTestId("getting-there-phone")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Call"));
    await fireEvent.press(screen.getByLabelText("Text"));
    expect(open.mock.calls).toEqual([["tel:+15555550142"], ["sms:+15555550142"]]);
    open.mockRestore();
  });
});
