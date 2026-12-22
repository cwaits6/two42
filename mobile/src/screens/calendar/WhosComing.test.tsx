import { render, screen } from "@testing-library/react-native";

import type { ReplySummary, Viewer } from "@/data/types";
import { NO_COUNTS, NO_HEAD_COUNT_SETTINGS } from "@/shared/headCounts";

import { comingCount, comingLists, WhosComing } from "./WhosComing";

jest.mock("@/data/photoLinks", () => ({ usePhotoLink: () => null }));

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

describe("Who's coming", () => {
  it("lists the people going, then the people who answered Maybe, each marked", async () => {
    await render(
      <WhosComing
        viewer={viewer}
        settings={NO_HEAD_COUNT_SETTINGS}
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

  it("shows nothing when nobody has answered Going or Maybe", async () => {
    await render(<WhosComing viewer={viewer} settings={NO_HEAD_COUNT_SETTINGS} replies={replies({})} />);
    expect(screen.queryByText("Who’s coming")).toBeNull();
  });

  it("leaves out a count that is none", () => {
    expect(comingCount(3, 0)).toBe("3 going");
    expect(comingCount(0, 2)).toBe("2 maybe");
    expect(comingCount(0, 0)).toBe("");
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

  describe("with head counts", () => {
    const settings = { ask_head_counts: true, allow_others: true, others_limit: 3, ask_childcare: true };
    const inHousehold = (id: string, first: string, relationship: "primary" | "child") => ({ ...person(id, first, "Stone"), family_id: "f1", relationship });
    const read = (childcare_kids: number | null) =>
      replies({
        going: 3,
        goingNames: [inHousehold("u2", "Ada", "primary"), person("u3", "Ben", "Hart"), inHousehold("u4", "Cy", "child")],
        headCounts: {
          totals: { adults: 3, kids: 1, others: 1, childcare_kids },
          own: NO_COUNTS,
          sets: [{ family_id: "f1", profile_id: null, others_adults: 1, others_kids: 0, childcare_kids: 1 }],
        },
      });

    it("shows a member the totals, with one row for each person and nobody's counts", async () => {
      await render(<WhosComing viewer={viewer} settings={settings} replies={read(null)} />);
      expect(screen.getByTestId("head-count")).toHaveTextContent("Head count3 adults · 1 kidIncludes 1 other coming");
      expect(names()).toEqual(["Ada Stone", "Ben Hart", "Cy Stone"]);
      expect(screen.queryByTestId("household-entry")).toBeNull();
      expect(screen.queryByText(/hildcare/)).toBeNull();
    });

    it("shows a host each household together with its counts, and the childcare total", async () => {
      await render(<WhosComing viewer={viewer} settings={settings} replies={read(1)} host />);
      expect(names()).toEqual(["Ada Stone", "Cy Stone", "Ben Hart"]);
      expect(screen.getAllByTestId("household-entry")).toHaveLength(1);
      expect(screen.getByTestId("household-entry")).toHaveTextContent(/Others coming: 1 adult · Childcare: 1 kid$/);
      expect(screen.getByText("1 kid needs childcare")).toBeTruthy();
    });

    it("leaves out a count whose setting is off", async () => {
      await render(<WhosComing viewer={viewer} settings={{ ...settings, ask_childcare: false }} replies={read(null)} host />);
      expect(screen.getByTestId("household-entry")).toHaveTextContent(/Others coming: 1 adult$/);
    });

    it("puts the member's own row in their household's entry", async () => {
      const mine = { ...inHousehold("u1", "Maya", "primary"), status: "yes" as const };
      await render(<WhosComing viewer={viewer} settings={settings} replies={{ ...read(1), mine: "yes", household: [mine] }} host />);
      expect(screen.getByTestId("household-entry")).toHaveTextContent(/Ada Stone.*Cy Stone.*Maya Lopez/);
    });
  });
});
