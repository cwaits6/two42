import { fireEvent, render, screen } from "@testing-library/react-native";

import OpenSourceLicenses from "@/app/(member)/profile/licenses";
import type { Notices } from "@/licenses/notices";
import { openWeb } from "@/shared/openWeb";

import { LicensesPage, paragraphs } from "./LicensesPage";

jest.mock("@/shared/openWeb", () => ({ openWeb: jest.fn() }));
jest.mock("expo-router", () => {
  const { Text } = jest.requireActual("react-native");
  return { Stack: { Screen: ({ options }: { options: { title: string } }) => <Text testID="title">{options.title}</Text> } };
});
jest.mock("@/licenses/notices", () => ({
  ...jest.requireActual("@/licenses/notices"),
  loadNotices: () => FIXTURE,
}));

const FIXTURE: Notices = {
  two42: {
    name: "two42",
    license: "GNU Affero General Public License v3.0, with the app store permission",
    source: "https://github.com/cwaits6/two42",
    texts: [0, 1],
  },
  packages: [
    { kind: "npm", name: "react-native", version: "0.85.0", license: "MIT", copyright: "Copyright (c) Meta Platforms, Inc.", text: 2 },
    { kind: "rust", name: "openmls", version: "0.9.2", license: "MIT", copyright: "Copyright (c) OpenMLS Authors", text: 3 },
    { kind: "font", name: "Inter typeface", version: "0.4.2", license: "OFL-1.1", copyright: "Copyright 2020 The Inter Project Authors", text: 4 },
    { kind: "c", name: "OpenSSL", version: "3.6.3", license: "Apache-2.0", copyright: "Copyright OpenSSL", text: 5, platform: "android" },
  ],
  texts: [
    "GNU AFFERO GENERAL PUBLIC LICENSE",
    "Additional permission: app store distribution",
    "MIT License for React Native",
    "MIT License for OpenMLS",
    "SIL OPEN FONT LICENSE",
    "Apache License",
  ],
};

beforeEach(() => jest.mocked(openWeb).mockClear());

type Host = { type: string; props: Record<string, unknown>; children: (Host | string)[] | null };

/** Every rendered host node, in reading order. */
function hosts(): Host[] {
  const out: Host[] = [];
  const walk = (node: Host | string | null) => {
    if (!node || typeof node === "string") return;
    out.push(node);
    node.children?.forEach(walk);
  };
  const json = screen.toJSON() as Host | Host[] | null;
  (Array.isArray(json) ? json : [json]).forEach(walk);
  return out;
}

const textsInOrder = () =>
  hosts()
    .filter((node) => node.type === "Text")
    .map((node) => (node.children ?? []).filter((child) => typeof child === "string").join(""));

describe("the open source licenses page", () => {
  it("starts with two42's license, a link to the source code and the license texts", async () => {
    await render(<LicensesPage notices={FIXTURE} />);
    const order = textsInOrder();
    expect(order.slice(0, 5)).toEqual([
      "two42",
      "GNU Affero General Public License v3.0, with the app store permission",
      "See the source code",
      "GNU AFFERO GENERAL PUBLIC LICENSE",
      "Additional permission: app store distribution",
    ]);
    expect(order.indexOf("See the source code")).toBeLessThan(order.indexOf("react-native 0.85.0"));
  });

  it("opens the source code", async () => {
    await render(<LicensesPage notices={FIXTURE} />);
    await fireEvent.press(screen.getByRole("link", { name: "See the source code" }));
    expect(openWeb).toHaveBeenCalledWith("https://github.com/cwaits6/two42");
  });

  it("shows each package's name, license, copyright line and full notice", async () => {
    await render(<LicensesPage notices={FIXTURE} />);
    for (const [title, license, copyright, text] of [
      ["react-native 0.85.0", "MIT", "Copyright (c) Meta Platforms, Inc.", "MIT License for React Native"],
      ["openmls 0.9.2", "MIT", "Copyright (c) OpenMLS Authors", "MIT License for OpenMLS"],
      ["Inter typeface 0.4.2", "OFL-1.1", "Copyright 2020 The Inter Project Authors", "SIL OPEN FONT LICENSE"],
    ]) {
      expect(screen.getByText(title)).toBeTruthy();
      expect(screen.getByText(copyright)).toBeTruthy();
      expect(screen.getByText(text)).toBeTruthy();
      expect(screen.getAllByText(license).length).toBeGreaterThan(0);
    }
  });

  it("leaves out what only the other platform's app includes", async () => {
    await render(<LicensesPage notices={FIXTURE} />);
    expect(screen.queryByText("OpenSSL 3.6.3")).toBeNull();
  });

  it("has no search and nothing to tap but the source link", async () => {
    await render(<LicensesPage notices={FIXTURE} />);
    expect(hosts().filter((node) => node.type === "TextInput")).toHaveLength(0);
    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  it("lets a notice be selected and copied", async () => {
    await render(<LicensesPage notices={FIXTURE} />);
    expect(screen.getByText("MIT License for OpenMLS")).toHaveProp("selectable", true);
  });
});

it("joins a notice's wrapped lines and keeps its paragraphs", () => {
  expect(paragraphs("MIT License\n\nCopyright (c) 2024 Ada\n\nPermission is hereby granted,\n  free of charge.\n")).toEqual([
    "MIT License",
    "Copyright (c) 2024 Ada",
    "Permission is hereby granted, free of charge.",
  ]);
});

it("titles the page Open source licenses and reads the generated notices", async () => {
  await render(<OpenSourceLicenses />);
  expect(screen.getByTestId("title")).toHaveTextContent("Open source licenses");
  expect(screen.getByText("openmls 0.9.2")).toBeTruthy();
});
