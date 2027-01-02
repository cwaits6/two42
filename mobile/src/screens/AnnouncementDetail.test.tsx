import { render, screen } from "@testing-library/react-native";

import type { Announcement } from "@/data/types";

import { AnnouncementBody } from "./AnnouncementDetail";

jest.mock("@/services", () => ({ backend: {} }));
jest.mock("./announcements/AnnouncementResponses", () => ({ AnnouncementResponses: () => null }));

const words = (text: string) => ({ type: "text", text, styles: {} });
const BLOCKS = JSON.stringify([
  { type: "heading", props: { level: 2 }, content: [words("Books")] },
  { type: "numberedListItem", props: { start: 3 }, content: [words("Read")] },
  { type: "paragraph", content: [{ type: "link", href: "https://example.test", content: [words("desk")] }] },
]);
const HTML = '<h2>Books</h2><ol start="3"><li>Read</li></ol><p><a href="https://example.test">desk</a></p>';

it.each([["the website's editor", BLOCKS], ["an older post's HTML", HTML]])("shows an announcement's formatting, never what is stored, from %s", async (_name, content) => {
  const announcement = { id: "a1", title: "New study", content, published_at: "2027-01-01T17:00:00.000Z", created_at: "2027-01-01T17:00:00.000Z" };
  await render(<AnnouncementBody announcement={announcement as Announcement} zone="America/New_York" />);
  expect(screen.getByText("New study")).toBeTruthy();
  expect(screen.getByRole("header", { name: "Books" })).toBeTruthy();
  expect(screen.getByText("3.")).toBeTruthy();
  expect(screen.getByRole("link")).toHaveTextContent("desk");
  expect(screen.queryByText(/[<>{}]/)).toBeNull();
});
