import { act, fireEvent, screen } from "@testing-library/react-native";
import { router, Stack } from "expo-router";
import { renderRouter } from "expo-router/testing-library";
import { useState } from "react";
import { BackHandler, Platform, Text } from "react-native";

import { pageTitle } from "@/ui/pageTitle";
import { useStackOptions } from "@/ui/stackOptions";

import { HOLD_MS } from "./holdLimits";
import { useCloseForm } from "./useCloseForm.android";
import { useHoldForm } from "./useHoldForm.android";


/** Every set of props the form's native header was drawn with. */
const mockHeaders: string[] = [];
jest.mock("react-native-screens", () => {
  const screens = jest.requireActual("react-native-screens");
  const { createElement } = jest.requireActual("react");
  return {
    ...screens,
    ScreenStackItem: (props: { headerConfig?: { title?: string; children?: unknown }; screenId: string }) => {
      if (props.screenId.includes("form")) {
        const { children: _children, ...config } = props.headerConfig ?? {};
        mockHeaders.push(JSON.stringify(config));
      }
      return createElement(screens.ScreenStackItem, { ...props, testID: props.screenId.includes("form") ? "form-screen" : undefined });
    },
  };
});

let finish: (saved: boolean) => void;
const write = jest.fn(() => new Promise<boolean>((done) => (finish = done)));
let finishOther: () => void;

/** A second write on the page, in a component of its own as a relationship is, with its own hold. */
function Other() {
  const [busy, setBusy] = useState(false);
  useHoldForm(busy);
  async function send() {
    setBusy(true);
    await new Promise<void>((done) => (finishOther = done));
    setBusy(false);
  }
  return <Text onPress={() => void send()}>Other</Text>;
}

/** Saves as each of the forms does: the hold ends and the page closes in the same tick. */
function Form() {
  const [busy, setBusy] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const close = useCloseForm();
  useHoldForm(busy || photoBusy);
  async function save() {
    setBusy(true);
    const saved = await write();
    setBusy(false);
    if (saved) close();
  }
  return (
    <>
      <Stack.Screen options={pageTitle("Edit profile")} />
      <Text onPress={() => void save()}>Save</Text>
      <Text onPress={() => setPhotoBusy(true)}>Photo</Text>
      <Other />
    </>
  );
}

const routes = {
  _layout: function Layout() {
    return <Stack screenOptions={useStackOptions()} />;
  },
  index: () => <Text>Profile</Text>,
  details: () => <Text>My profile</Text>,
  form: Form,
};

const os = Platform.OS;
let backTaps: Parameters<typeof BackHandler.addEventListener>[1][];
beforeEach(async () => {
  Platform.OS = "android";
  backTaps = [];
  jest.spyOn(BackHandler, "addEventListener").mockImplementation((_event, tap) => {
    backTaps.push(tap);
    return { remove: () => (backTaps = backTaps.filter((one) => one !== tap)) };
  });
  await renderRouter(routes, { initialUrl: "/" });
  await act(async () => router.push("/details" as never));
  await act(async () => router.push("/form" as never));
  expect(screen).toHavePathname("/form");
  // The header as the form opened is what the later ones are compared with.
  mockHeaders.splice(0, mockHeaders.length - 1);
});
afterEach(() => {
  Platform.OS = os;
  jest.useRealTimers();
  jest.restoreAllMocks();
});

const tapArrow = () => act(async () => screen.getByTestId("form-screen").props.onHeaderBackButtonClicked());
/** As Android does: the newest listener first, until one takes it. */
const pressBack = () => act(async () => void [...backTaps].reverse().some((tap) => tap({} as never)));

it("closes once as the save lands, and draws the same native header throughout", async () => {
  await fireEvent.press(screen.getByText("Save"));
  await act(async () => finish(true));
  expect(screen).toHavePathname("/details");
  expect(new Set(mockHeaders).size).toBe(1);
});

it.each([["top bar's arrow", tapArrow], ["phone's Back", pressBack]])("refuses the %s during a save, and takes it once the save failed", async (_way, leave) => {
  await fireEvent.press(screen.getByText("Save"));
  await leave();
  expect(screen).toHavePathname("/form");
  await act(async () => finish(false));
  await leave();
  expect(screen).toHavePathname("/details");
  expect(new Set(mockHeaders).size).toBe(1);
});

it("holds the next save too, after one that ran past the limit", async () => {
  jest.useFakeTimers();
  await fireEvent.press(screen.getByText("Save"));
  await act(async () => jest.advanceTimersByTime(HOLD_MS));
  await act(async () => finish(false));
  await fireEvent.press(screen.getByText("Save"));
  await tapArrow();
  expect(screen).toHavePathname("/form");
  await act(async () => jest.advanceTimersByTime(HOLD_MS));
  await tapArrow();
  expect(screen).toHavePathname("/details");
});

it.each(["Photo", "Other"])("closes once as the save lands while another write holds the page: %s", async (other) => {
  await fireEvent.press(screen.getByText(other));
  await fireEvent.press(screen.getByText("Save"));
  await tapArrow();
  expect(screen).toHavePathname("/form");
  await act(async () => finish(true));
  expect(screen).toHavePathname("/details");
  expect(new Set(mockHeaders).size).toBe(1);
  if (other === "Other") await act(async () => finishOther());
  expect(screen).toHavePathname("/details");
});

it.each(["Photo", "Other"])("keeps the page held by another write when the save fails: %s", async (other) => {
  await fireEvent.press(screen.getByText(other));
  await fireEvent.press(screen.getByText("Save"));
  await act(async () => finish(false));
  await tapArrow();
  expect(screen).toHavePathname("/form");
});
