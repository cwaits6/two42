import { act, render, screen } from "@testing-library/react-native";
import { AppState, Text } from "react-native";

import { readMinimum } from "./minimum";
import { UpdateGate } from "./UpdateGate";
import { updateCheck } from "./updateCheck";

jest.mock("expo-constants", () => ({ expoConfig: { version: "0.40.0" } }));
jest.mock("./minimum", () => ({ readMinimum: jest.fn(async () => null) }));

const minimum = jest.mocked(readMinimum);
const HEADING = "To keep using two42, update to the latest version";

type Listener = (state: string) => void;
const listeners: Listener[] = [];
const remove = jest.fn();
jest.spyOn(AppState, "addEventListener").mockImplementation((_type, listener) => {
  listeners.push(listener as Listener);
  return { remove } as unknown as ReturnType<typeof AppState.addEventListener>;
});

async function answer(value: string | null) {
  minimum.mockResolvedValueOnce(value);
  await act(async () => {
    await updateCheck.check();
  });
}

function app() {
  return (
    <UpdateGate>
      <Text>The app</Text>
    </UpdateGate>
  );
}

beforeEach(() => {
  listeners.length = 0;
  remove.mockClear();
});

describe("UpdateGate", () => {
  it("asks as the app loads", () => {
    expect(minimum).toHaveBeenCalledTimes(1);
  });

  it("shows the app while the answer is unknown", async () => {
    await render(app());
    expect(updateCheck.get()).toBe("unknown");
    expect(screen.getByText("The app")).toBeTruthy();
    expect(screen.queryByText(HEADING)).toBeNull();
  });

  it("shows the app, and nothing else, at or above the minimum", async () => {
    await render(app());
    await answer("0.40.0");
    expect(screen.getByText("The app")).toBeTruthy();
    expect(screen.queryByTestId("update-screen")).toBeNull();
  });

  it("shows only the update screen below the minimum", async () => {
    await render(app());
    await answer("0.40.1");
    expect(screen.getByText(HEADING)).toBeTruthy();
    expect(screen.queryByText("The app")).toBeNull();
  });

  it("asks again each time the app returns to the foreground", async () => {
    await answer("0.40.0");
    await render(app());
    minimum.mockClear();
    minimum.mockResolvedValueOnce("0.41.0");
    await act(async () => {
      for (const listener of listeners) listener("background");
    });
    expect(minimum).not.toHaveBeenCalled();
    await act(async () => {
      for (const listener of listeners) listener("active");
    });
    expect(minimum).toHaveBeenCalledTimes(1);
    expect(screen.getByText(HEADING)).toBeTruthy();
  });

  it("stops listening when it unmounts", async () => {
    const { unmount } = await render(app());
    await unmount();
    expect(remove).toHaveBeenCalledTimes(1);
  });
});
