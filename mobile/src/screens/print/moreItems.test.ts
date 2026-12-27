import { directoryMoreItems } from "./moreItems";

jest.mock("@/services", () => ({ backend: {} }));

const actions = { saveEveryone: jest.fn(), print: jest.fn() };

it("offers Print after Save everyone in the iPhone app", () => {
  const items = directoryMoreItems("ios", actions);
  expect(items.map((item) => item.label)).toEqual(["Save everyone to my contacts", "Print"]);
  items[1].onPress();
  expect(actions.print).toHaveBeenCalledTimes(1);
  expect(actions.saveEveryone).not.toHaveBeenCalled();
});

it("has no Print item in the Android app", () => {
  expect(directoryMoreItems("android", actions).map((item) => item.label)).toEqual(["Save everyone to my contacts"]);
});
