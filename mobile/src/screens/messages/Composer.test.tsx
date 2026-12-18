import { fireEvent, render, screen } from "@testing-library/react-native";

import type { ChatPerson } from "@/data/messages/types";

import { Composer, MESSAGE_MAX } from "./Composer";

jest.mock("./pickPhotos", () => ({ choosePhotos: jest.fn(), takePhoto: jest.fn(), discardPicked: jest.fn() }));
jest.mock("@/ui/Avatar", () => ({ Avatar: () => null }));
jest.mock("@/ui/Icon", () => ({ Icon: () => null }));

const bo: ChatPerson = { id: "p2", name: "Bo Reyes", firstName: "Bo", photo: null, deleted: false };

async function renderComposer() {
  await render(<Composer people={[bo]} editing={null} onSend={jest.fn()} onCancelEdit={jest.fn()} onTyping={jest.fn()} />);
  return () => screen.getByTestId("composer-input").props.value as string;
}

describe("Composer mentions", () => {
  it("puts the chosen name in the text", async () => {
    const value = await renderComposer();
    await fireEvent.changeText(screen.getByTestId("composer-input"), "Thanks @bo");
    await fireEvent.press(screen.getByLabelText("Mention Bo Reyes"));
    expect(value()).toBe("Thanks @Bo Reyes ");
  });

  it("leaves the text unchanged when the name would take it past the limit", async () => {
    const value = await renderComposer();
    const near = `${"x".repeat(MESSAGE_MAX - 4)} @bo`;
    await fireEvent.changeText(screen.getByTestId("composer-input"), near);
    await fireEvent.press(screen.getByLabelText("Mention Bo Reyes"));
    expect(value()).toBe(near);
    expect(value().length).toBeLessThanOrEqual(MESSAGE_MAX);
  });

  it("puts the name in when it ends exactly at the limit", async () => {
    const value = await renderComposer();
    const filled = `${"x".repeat(MESSAGE_MAX - "@Bo Reyes ".length - 1)} @bo`;
    await fireEvent.changeText(screen.getByTestId("composer-input"), filled);
    await fireEvent.press(screen.getByLabelText("Mention Bo Reyes"));
    expect(value()).toHaveLength(MESSAGE_MAX);
    expect(value().endsWith("@Bo Reyes ")).toBe(true);
  });
});
