import { render, screen, within } from "@testing-library/react-native";

import type { ReplySummary, Viewer } from "@/data/types";

import { withHouseholdReply } from "./householdReplies";
import { comingLists, WhosComing } from "./WhosComing";

jest.mock("@/data/photoLinks", () => ({ usePhotoLink: (stored?: string | null) => (stored ? `signed:${stored}` : null) }));

const viewer = {
  userId: "u1",
  firstName: "Maya",
  preferredName: null,
  lastName: "Lopez",
  suffix: null,
  avatarUrl: null,
} as Viewer;
const person = (id: string, first_name: string, last_name: string, suffix: string | null = null) => ({
  id,
  first_name,
  last_name,
  preferred_name: null,
  suffix,
  avatar_url: null,
});
const replies = (fields: Partial<ReplySummary>): ReplySummary => ({ going: 0, maybe: 0, goingNames: [], mine: null, household: [], ...fields });

const names = () => screen.getAllByText(/^(Ada|Ben|Cy|Maya) /).map((node) => node.props.children as string);
const photos = () => screen.queryAllByTestId("avatar-photo", { includeHiddenElements: true }).map((node) => [node.props.source].flat()[0].uri as string);

describe("Who's coming", () => {
  it("lists the people going, then the people who answered Maybe, each marked", async () => {
    await render(
      <WhosComing
        viewer={viewer}
        replies={replies({
          going: 2,
          maybe: 1,
          goingNames: [person("u2", "Ada", "Stone"), person("u3", "Ben", "Hart", "Jr.")],
          maybeNames: [person("u4", "Cy", "Moss")],
        })}
      />,
    );
    expect(screen.getByText("Who’s coming")).toBeTruthy();
    expect(screen.getByText("2 going · 1 maybe")).toBeTruthy();
    expect(names()).toEqual(["Ada Stone", "Ben Hart Jr.", "Cy Moss"]);
    expect(screen.getAllByText("Maybe")).toHaveLength(1);
  });

  it("shows a person's photo beside their name", async () => {
    const ada = { ...person("u2", "Ada", "Stone"), avatar_url: "o1/profiles/u2/a.jpg" };
    await render(<WhosComing viewer={viewer} replies={replies({ going: 2, goingNames: [ada, person("u3", "Ben", "Hart")] })} />);
    expect(photos()).toEqual(["signed:o1/profiles/u2/a.jpg"]);
  });

  it("shows nothing when nobody has answered Going or Maybe", async () => {
    await render(<WhosComing viewer={viewer} replies={replies({})} />);
    expect(screen.queryByText("Who’s coming")).toBeNull();
  });

  it("places the member's own row from their answer, wherever the read had them", () => {
    const read = replies({
      going: 2,
      maybe: 1,
      goingNames: [person("u1", "Maya", "Lopez"), person("u2", "Ada", "Stone")],
      maybeNames: [person("u4", "Cy", "Moss")],
      mine: "yes",
    });
    expect(comingLists(read, viewer).going.map((p) => p.id)).toEqual(["u2", "u1"]);

    const changed = comingLists({ ...read, mine: "maybe" }, viewer);
    expect(changed.going.map((p) => p.id)).toEqual(["u2"]);
    expect(changed.maybe.map((p) => p.id)).toEqual(["u4", "u1"]);

    const cleared = comingLists({ ...read, mine: null }, viewer);
    expect([...cleared.going, ...cleared.maybe].map((p) => p.id)).toEqual(["u2", "u4"]);
  });

  it("reads a summary with no Maybe names as none", () => {
    expect(comingLists(replies({ going: 1, goingNames: [person("u2", "Ada", "Stone")] }), viewer).maybe).toEqual([]);
  });
});

describe("Who's coming with the names kept back", () => {
  it("shows the counts and no names, the member's and their household's included", async () => {
    await render(
      <WhosComing
        viewer={viewer}
        replies={replies({
          going: 3,
          maybe: 1,
          mine: "yes",
          namesHidden: true,
          household: [{ ...person("u5", "Ben", "Lopez"), status: "yes" }],
        })}
      />,
    );
    expect(screen.getByText("Who’s coming")).toBeTruthy();
    expect(screen.getByText("3 going · 1 maybe")).toBeTruthy();
    expect(screen.queryByText(/Lopez/)).toBeNull();
  });

  it("shows nothing when nobody has answered Going or Maybe", async () => {
    await render(<WhosComing viewer={viewer} replies={replies({ namesHidden: true })} />);
    expect(screen.queryByText("Who’s coming")).toBeNull();
  });
});

describe("Who's coming for a host", () => {
  const home = (id: string, first: string, family_id: string | null, last = "Lopez") => ({ ...person(id, first, last), family_id });
  const hosted = replies({
    going: 4,
    goingNames: [home("u2", "Ada", null, "Stone"), home("u5", "Ben", "f1"), home("u6", "Cy", null)],
    mine: null,
    household: [{ ...home("u1", "Maya", "f1"), status: null }, { ...home("u5", "Ben", "f1"), status: "yes" }],
    host: { no: 1, noReply: 1, noNames: [home("u7", "Ada", null, "Hart")], noReplyNames: [home("u1", "Maya", "f1")] },
  });
  const inList = (heading: string) =>
    within(screen.getByTestId(`attendees-${heading}`)).getAllByText(/^(Ada|Ben|Cy|Maya) /).map((node) => node.props.children);

  it("lists every answer by last name, with a count that keeps an answer it can't name", async () => {
    await render(<WhosComing viewer={viewer} replies={hosted} />);
    expect(screen.getByText("4 going · 1 can’t go · 1 no reply yet")).toBeTruthy();
    expect(inList("Going")).toEqual(["Ben Lopez", "Cy Lopez", "Ada Stone"]);
    expect(inList("Can’t go")).toEqual(["Ada Hart"]);
    expect(inList("No reply yet")).toEqual(["Maya Lopez"]);
    expect(screen.queryByTestId("attendees-Maybe")).toBeNull();
    expect(screen.queryByTestId("household-entry")).toBeNull();
  });

  it("keeps a household together under Maybe, and shows a photo in any list", async () => {
    const cy = { ...home("u7", "Cy", null, "Hart"), avatar_url: "o1/profiles/u7/c.jpg" };
    await render(
      <WhosComing
        viewer={viewer}
        replies={replies({
          maybe: 2,
          maybeNames: [home("u5", "Ben", "f1"), home("u6", "Ada", "f1")],
          mine: "no",
          host: { no: 1, noReply: 1, noNames: [], noReplyNames: [cy] },
        })}
      />,
    );
    const entry = within(within(screen.getByTestId("attendees-Maybe")).getByTestId("household-entry"));
    expect(entry.getAllByText(/Lopez$/).map((node) => node.props.children)).toEqual(["Ada Lopez", "Ben Lopez"]);
    expect(photos()).toEqual(["signed:o1/profiles/u7/c.jpg"]);
  });

  it("puts the host with their household once they answer the same, and leaves a hidden person apart", async () => {
    await render(<WhosComing viewer={viewer} replies={withHouseholdReply(hosted, "u1", ["u1"], "yes")} />);
    expect(screen.getByText("5 going · 1 can’t go")).toBeTruthy();
    const entry = within(screen.getByTestId("household-entry"));
    expect(entry.getAllByText(/Lopez$/).map((node) => node.props.children)).toEqual(["Ben Lopez", "Maya Lopez"]);
    expect(screen.queryByTestId("attendees-No reply yet")).toBeNull();
  });
});
