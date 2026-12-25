import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { PixelRatio, Platform, StyleSheet } from "react-native";

import { backend } from "@/services";

import { EventMap } from "./EventMap";

jest.mock("@/services", () => ({ backend: { locationMap: jest.fn() } }));
jest.mock("expo-image", () => {
  const { View } = jest.requireActual("react-native");
  return { Image: (props: object) => <View testID="event-map-picture" {...props} /> };
});

const locationMap = jest.mocked(backend.locationMap);
const ADDRESS = "200 Oak St, Springfield, IL 62701, USA";
const platform = Platform.OS;

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

/** The card tells the map how wide it is. */
async function measure(width = 320.4) {
  await fireEvent(screen.getByTestId("event-map-measure"), "layout", { nativeEvent: { layout: { width, height: 0 } } });
  await act(async () => {});
}

async function show(location = ADDRESS, onPress = jest.fn()) {
  const view = await render(<EventMap location={location} onPress={onPress} />);
  await measure();
  return { view, onPress };
}

/** The map is hidden from VoiceOver, so a query has to ask for hidden elements to find it. */
const map = () => screen.queryByTestId("event-map", { includeHiddenElements: true });

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(PixelRatio, "get").mockReturnValue(3);
  locationMap.mockResolvedValue("AQID");
});

afterEach(() => {
  jest.restoreAllMocks();
  Platform.OS = platform;
});

describe("the map of an event's location", () => {
  it("asks for a picture as wide as the card and 140 points high", async () => {
    await render(<EventMap location={ADDRESS} onPress={jest.fn()} />);
    expect(locationMap).not.toHaveBeenCalled();
    await measure();
    expect(locationMap).toHaveBeenCalledTimes(1);
    expect(locationMap).toHaveBeenCalledWith(ADDRESS, { width: 320, height: 140, scale: 3 });
  });

  it("shows the picture at the full width of the card, 140 points high, with a 16-point radius", async () => {
    await show();
    expect(StyleSheet.flatten(map()!.props.style)).toMatchObject({ width: "100%", height: 140, borderRadius: 16 });
    expect(screen.getByTestId("event-map-picture", { includeHiddenElements: true }).props).toMatchObject({ source: { uri: "data:image/png;base64,AQID" }, contentFit: "cover" });
  });

  it("does on a tap what it is told, which is what Directions does", async () => {
    const { onPress } = await show();
    await fireEvent.press(map()!);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("is skipped by VoiceOver", async () => {
    await show();
    expect(map()!.props).toMatchObject({ accessible: false, accessibilityElementsHidden: true, importantForAccessibility: "no-hide-descendants" });
    expect(screen.queryByTestId("event-map")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("renders no frame while the picture is on its way", async () => {
    const late = deferred<string | null>();
    locationMap.mockReturnValue(late.promise);
    await show();
    expect(map()).toBeNull();
    expect(screen.getByTestId("event-map-measure").children).toHaveLength(0);
    await act(async () => late.resolve("AQID"));
    expect(map()).toBeTruthy();
  });

  it.each([
    ["the location is not a real address", () => Promise.resolve(null)],
    ["the lookup fails", () => Promise.reject(new Error("offline"))],
    ["the lookup never answers", () => new Promise<string | null>(() => {})],
  ])("renders nothing when %s", async (_name, answer) => {
    locationMap.mockImplementation(answer);
    await show("Room 242");
    expect(map()).toBeNull();
    expect(screen.getByTestId("event-map-measure").children).toHaveLength(0);
  });

  it("drops the picture of a location the event no longer has, and a late answer for it", async () => {
    const late = deferred<string | null>();
    locationMap.mockReturnValueOnce(late.promise).mockResolvedValueOnce(null);
    const { view } = await show();
    await view.rerender(<EventMap location="Room 242" onPress={jest.fn()} />);
    await act(async () => late.resolve("AQID"));
    expect(map()).toBeNull();
    expect(locationMap).toHaveBeenLastCalledWith("Room 242", expect.anything());
  });

  it.each([
    ["has no map", () => Promise.resolve(null)],
    ["never gets an answer", () => new Promise<string | null>(() => {})],
  ])("takes the map away when the location changes to one that %s", async (_name, answer) => {
    const { view } = await show();
    expect(map()).toBeTruthy();
    locationMap.mockImplementation(answer);
    await view.rerender(<EventMap location="Room 242" onPress={jest.fn()} />);
    await act(async () => {});
    expect(map()).toBeNull();
    expect(screen.getByTestId("event-map-measure").children).toHaveLength(0);
  });

  it("keeps the new location's map when the old location's answer comes late", async () => {
    const late = deferred<string | null>();
    locationMap.mockReturnValueOnce(late.promise).mockResolvedValueOnce("BAUG");
    const { view } = await show("12 Elm St, Springfield, IL 62701, USA");
    await view.rerender(<EventMap location={ADDRESS} onPress={jest.fn()} />);
    await act(async () => {});
    await act(async () => late.resolve("AQID"));
    expect(screen.getByTestId("event-map-picture", { includeHiddenElements: true }).props.source).toEqual({ uri: "data:image/png;base64,BAUG" });
  });

  it("is left out on Android", async () => {
    Platform.OS = "android";
    await render(<EventMap location={ADDRESS} onPress={jest.fn()} />);
    expect(screen.queryByTestId("event-map-measure")).toBeNull();
    expect(locationMap).not.toHaveBeenCalled();
  });
});
