import { fireEvent, render, screen } from "@testing-library/react-native";

import type { DirectoryHouseholdFull, DirectoryPerson } from "@/data/types";
import { LIVE_UNAVAILABLE, type LiveDirectoryOn } from "@/shared/livePlan";

import { HouseholdDetail, PersonDetail } from "./PersonDetail";
import type { LiveControls } from "./useDirectory";

jest.mock("@/ui/Avatar", () => ({ Avatar: () => null, HouseholdPhoto: () => null }));

const henry = {
  id: "henry",
  first_name: "Henry",
  last_name: "Mockingham",
  preferred_name: null,
  suffix: null,
  relationship: "primary",
  family_id: "h1",
  email: null,
  phone_mobile: null,
  phone_home: null,
  phone_work: null,
  address_line1: null,
  address_line2: null,
  city: null,
  state: null,
  postal_code: null,
  birth_month: null,
  birth_day: null,
  birth_year: null,
  occupation: null,
  employer: null,
  groups: [],
  avatar_url: null,
  bio: null,
  gender: "male",
} as DirectoryPerson;
const olivia = { ...henry, id: "olivia", first_name: "Olivia", relationship: "spouse", gender: "female" } as DirectoryPerson;

const household = {
  id: "h1",
  family_name: "Mockingham",
  phone_home: null,
  phone_profile_id: null,
  address_line1: null,
  address_line2: null,
  city: null,
  state: null,
  postal_code: null,
  photo_url: null,
  people: [],
  anniversary_month: null,
  anniversary_day: null,
  anniversary_year: null,
  members: [
    { id: "olivia", first_name: "Olivia", last_name: "Mockingham", preferred_name: null, relationship: "spouse", phone_mobile: "+12175550112" },
    { id: "henry", first_name: "Henry", last_name: "Mockingham", preferred_name: null, relationship: "primary", phone_mobile: null },
  ],
  family_members_list: [
    { id: "ruth", first_name: "Ruth", last_name: "Smith", preferred_name: null, relationship: "parent", claimed_profile_id: null, graduation_year: null },
    { id: "ben", first_name: "Ben", last_name: "Mockingham", preferred_name: null, relationship: "child", claimed_profile_id: null, graduation_year: 2036 },
    { id: "claimed", first_name: "Olivia", last_name: "Mockingham", preferred_name: null, relationship: "spouse", claimed_profile_id: "olivia", graduation_year: null },
  ],
} as unknown as DirectoryHouseholdFull;

const live = (overrides: Partial<LiveDirectoryOn>): LiveDirectoryOn => ({
  mode: "live",
  unavailable: false,
  people: {},
  households: {},
  children: {},
  canHide: { person: null, household: null },
  ...overrides,
});
const controls = (on: LiveDirectoryOn, hide = jest.fn()): LiveControls => ({ live: on, hide, busy: false });
const texts = () => screen.queryAllByText(/./).map((node) => String(node.props.children));

describe("someone hidden from the directory", () => {
  // Details a hidden row never carries, so the page is seen to leave them out itself.
  const hidden = { ...henry, preferred_name: "Hank", email: "henry@example.test", bio: "Hi", hidden: true } as DirectoryPerson;

  it("shows the name and nothing else, with no way to message or save them", async () => {
    await render(<PersonDetail person={hidden} household={household} viewerId="olivia" controls={null} onMessage={jest.fn()} onSaveContact={jest.fn()} />);
    expect(texts()).toEqual(["Hank Mockingham"]);
    expect(screen.queryByText(/Son|Daughter|Child|Primary/)).toBeNull();
    expect(screen.queryByTestId("person-message")).toBeNull();
    expect(screen.queryByTestId("save-contact")).toBeNull();
  });

  it("keeps Edit my details on the viewer's own page, and Unblock on someone blocked", async () => {
    const onUnblock = jest.fn();
    const { rerender } = await render(<PersonDetail person={hidden} household={null} viewerId="henry" controls={null} onEdit={jest.fn()} />);
    expect(screen.getByTestId("edit-my-details")).toBeTruthy();
    await rerender(
      <PersonDetail person={hidden} household={null} viewerId="olivia" controls={null} onEdit={jest.fn()} blocked={{ firstName: "Hank", onUnblock }} />,
    );
    expect(screen.queryByTestId("edit-my-details")).toBeNull();
    await fireEvent.press(screen.getByLabelText("Unblock Hank"));
    expect(onUnblock).toHaveBeenCalled();
  });
});

describe("a person's entry", () => {
  it("says when the viewer blocked the person, and unblocks from the notice", async () => {
    const onUnblock = jest.fn();
    await render(
      <PersonDetail person={olivia} household={null} viewerId="henry" controls={null} blocked={{ firstName: "Olivia", onUnblock }} />,
    );
    expect(
      screen.getByText("You blocked Olivia. Their posts are hidden from you, except anonymous ones and posts in groups where you lead or moderate."),
    ).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Unblock Olivia"));
    expect(onUnblock).toHaveBeenCalled();
  });

  it("shows no notice for someone not blocked", async () => {
    await render(<PersonDetail person={olivia} household={null} viewerId="henry" controls={null} />);
    expect(screen.queryByText(/You blocked/)).toBeNull();
    expect(screen.queryByText("Unblock")).toBeNull();
  });

  it("shows the formal name, relationship, teams, phones, address and birthday the way the web does", async () => {
    await render(
      <PersonDetail
        person={{
          ...olivia,
          preferred_name: "Liv",
          phone_mobile: "+12175550112",
          birth_month: 3,
          birth_day: 14,
          occupation: "Teacher",
          employer: "Springfield Schools",
          groups: [{ id: "t1", name: "Serving Team", color: null, icon: null }],
        }}
        household={{ ...household, phone_home: "+12175550105", address_line1: "505 Example Drive", city: "Springfield", state: "IL", postal_code: "62703" }}
        controls={null}
      />,
    );
    expect(screen.getByText("Liv Mockingham")).toBeTruthy();
    expect(screen.getByText("(Olivia Mockingham)")).toBeTruthy();
    expect(screen.getByText("Spouse")).toBeTruthy();
    expect(screen.getByText("Serving Team")).toBeTruthy();
    expect(screen.getByText("(217) 555-0105")).toBeTruthy();
    expect(screen.getByText("home")).toBeTruthy();
    expect(screen.getByText("505 Example Drive\nSpringfield, IL 62703")).toBeTruthy();
    expect(screen.getByText("Birthday — March 14")).toBeTruthy();
    expect(screen.getByText("Teacher")).toBeTruthy();
    expect(screen.getByText("Springfield Schools")).toBeTruthy();
  });

  it("writes an address with no city without a leading comma", async () => {
    await render(
      <PersonDetail person={olivia} household={{ ...household, address_line1: "505 Example Drive", state: "IL", postal_code: "62703" }} controls={null} />,
    );
    expect(screen.getByText("505 Example Drive\nIL 62703")).toBeTruthy();
  });

  it("names no relationship for the primary, and says so when nothing is shared", async () => {
    await render(<PersonDetail person={henry} household={household} controls={null} />);
    expect(screen.queryByText("Primary")).toBeNull();
    expect(screen.getByText("No contact details shared.")).toBeTruthy();
  });

  it("offers Edit my details on the member's own entry only", async () => {
    const onEdit = jest.fn();
    const own = await render(<PersonDetail person={henry} household={household} viewerId="henry" controls={null} onEdit={onEdit} />);
    await fireEvent.press(screen.getByText("Edit my details"));
    expect(onEdit).toHaveBeenCalled();
    await own.unmount();
    await render(<PersonDetail person={olivia} household={household} viewerId="henry" controls={null} onEdit={onEdit} />);
    expect(screen.queryByText("Edit my details")).toBeNull();
  });

  it("offers Save to my phone contacts on every entry", async () => {
    const onSaveContact = jest.fn();
    await render(<PersonDetail person={olivia} household={household} controls={null} onSaveContact={onSaveContact} />);
    await fireEvent.press(screen.getByText("Save to my phone contacts"));
    expect(onSaveContact).toHaveBeenCalledWith(olivia);
  });

  it("says when the church's records can't be read", async () => {
    await render(<PersonDetail person={henry} household={household} controls={controls(LIVE_UNAVAILABLE)} />);
    expect(screen.getByText("Details from your church's records: Not available right now")).toBeTruthy();
  });

  it("marks a birthday and an address the records couldn't give", async () => {
    const on = live({ people: { henry: { birthday: { state: "unavailable" } } }, households: { h1: { address: { state: "unavailable" } } } });
    await render(<PersonDetail person={henry} household={household} controls={controls(on)} />);
    expect(screen.getByText("Birthday — Not available right now")).toBeTruthy();
    expect(screen.getByText("Address — Not available right now")).toBeTruthy();
  });

  it("lets the member hide their own live birthday, and show it again", async () => {
    const hide = jest.fn();
    const shown = live({ people: { henry: { birthday: { state: "shown", value: { month: 4, day: 4 } } } }, canHide: { person: "henry", household: null } });
    const first = await render(<PersonDetail person={{ ...henry, birth_month: 4, birth_day: 4 }} household={household} controls={controls(shown, hide)} />);
    await fireEvent.press(screen.getByLabelText("Don't show: birthday"));
    expect(hide).toHaveBeenLastCalledWith("birthday", true);
    await first.unmount();

    const hidden = live({ people: { henry: { birthday: { state: "hidden" } } }, canHide: { person: "henry", household: null } });
    await render(<PersonDetail person={henry} household={household} controls={controls(hidden, hide)} />);
    expect(screen.getByText("Birthday — not shown in the directory")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Show again: birthday"));
    expect(hide).toHaveBeenLastCalledWith("birthday", false);
  });

  it("offers no hide on someone else's live birthday", async () => {
    const shown = live({ people: { olivia: { birthday: { state: "shown", value: { month: 3, day: 14 } } } }, canHide: { person: "henry", household: "h1" } });
    await render(<PersonDetail person={{ ...olivia, birth_month: 3, birth_day: 14 }} household={household} controls={controls(shown)} />);
    expect(screen.queryByLabelText("Don't show: birthday")).toBeNull();
  });
});

describe("a child's relationship", () => {
  const child = (id: string, gender: DirectoryPerson["gender"]) =>
    ({ ...henry, id, first_name: id, relationship: "child", gender }) as DirectoryPerson;

  it.each([
    ["male", "Son"],
    ["female", "Daughter"],
    [null, "Child"],
  ] as const)("reads on their entry by their gender: %s gives %s", async (gender, label) => {
    await render(<PersonDetail person={child("Owen", gender)} household={household} controls={null} />);
    expect(screen.getByText(label)).toBeTruthy();
  });

  it("stays Spouse for a spouse with a gender", async () => {
    await render(<PersonDetail person={olivia} household={household} controls={null} />);
    expect(screen.getByText("Spouse")).toBeTruthy();
    expect(screen.queryByText(/Son|Daughter/)).toBeNull();
  });

  it("reads on the household's entry by the gender the viewer can read, and leaves a listed child alone", async () => {
    const member = (id: string) => ({ id, first_name: id, last_name: "Mockingham", preferred_name: null, relationship: "child", phone_mobile: null });
    const grown = {
      ...household,
      members: [member("Owen"), member("Ivy"), member("Robin"), member("Unread")],
      family_members_list: [
        { id: "jack", first_name: "Jack", last_name: "Mockingham", preferred_name: null, relationship: "child", claimed_profile_id: null, graduation_year: null },
      ],
    } as unknown as DirectoryHouseholdFull;
    // Unread is in the household but not among the people this viewer can read.
    await render(
      <HouseholdDetail
        household={grown}
        people={[child("Owen", "male"), child("Ivy", "female"), child("Robin", null)]}
        viewerFamilyId={null}
        today={new Date(2026, 11, 2)}
        controls={null}
      />,
    );
    const shown = texts();
    const after = (name: string) => shown[shown.indexOf(`${name} Mockingham`) + 1];
    expect(after("Owen")).toBe("Son");
    expect(after("Ivy")).toBe("Daughter");
    expect(after("Robin")).toBe("Child");
    expect(after("Unread")).toBe("Child");
    expect(shown.filter((text) => /^(Son|Daughter|Child)$/.test(text))).toHaveLength(4);
  });
});

describe("a household's entry", () => {
  const props = { people: [henry, olivia], viewerFamilyId: null, today: new Date(2026, 11, 2), controls: null };

  it("lists people in the web's order with its subtitles, each claimed record once", async () => {
    await render(<HouseholdDetail household={household} {...props} />);
    const shown = texts();
    const order = ["Henry Mockingham", "Olivia Mockingham", "Ben Mockingham", "Ruth Smith"].map((name) => shown.indexOf(name));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(order).not.toContain(-1);
    expect(shown.filter((text) => text === "Olivia Mockingham")).toHaveLength(1);
    expect(screen.getByText("(217) 555-0112 · mobile")).toBeTruthy();
    expect(screen.getByText("3rd grade")).toBeTruthy();
    expect(screen.getByText("Parent")).toBeTruthy();
  });

  it("shows an adult a church admin invited as Child, with no grade", async () => {
    const people = household.family_members_list.map((fm) => (fm.id === "ben" ? { ...fm, listed_as_adult: true } : fm));
    await render(<HouseholdDetail household={{ ...household, family_members_list: people }} {...props} />);
    expect(screen.getByText("Child")).toBeTruthy();
    expect(screen.queryByText("3rd grade")).toBeNull();
  });

  it("moves a child's grade up in August", async () => {
    await render(<HouseholdDetail household={household} {...props} today={new Date(2027, 7, 1)} />);
    expect(screen.getByText("4th grade")).toBeTruthy();
  });

  it("opens the entry of someone the member may read", async () => {
    const onOpenPerson = jest.fn();
    await render(<HouseholdDetail household={household} {...props} people={[olivia]} onOpenPerson={onOpenPerson} />);
    await fireEvent.press(screen.getByText("Olivia Mockingham"));
    expect(onOpenPerson).toHaveBeenCalledWith(olivia);
    await fireEvent.press(screen.getByText("Henry Mockingham"));
    expect(onOpenPerson).toHaveBeenCalledTimes(1);
  });

  it("shows the anniversary only with a month, a day and a spouse", async () => {
    const married = { ...household, anniversary_month: 6, anniversary_day: 14, anniversary_year: 2005 };
    const first = await render(<HouseholdDetail household={married} {...props} />);
    expect(screen.getByText("Anniversary — June 14, 2005")).toBeTruthy();
    await first.unmount();
    const single = { ...married, members: married.members.slice(1), family_members_list: married.family_members_list.slice(0, 2) };
    await render(<HouseholdDetail household={single} {...props} />);
    expect(screen.queryByText(/Anniversary/)).toBeNull();
  });

  it("offers Edit household on the member's own household only", async () => {
    const onEdit = jest.fn();
    const own = await render(<HouseholdDetail household={household} {...props} viewerFamilyId="h1" onEdit={onEdit} />);
    await fireEvent.press(screen.getByText("Edit household"));
    expect(onEdit).toHaveBeenCalled();
    await own.unmount();
    await render(<HouseholdDetail household={household} {...props} viewerFamilyId="h2" onEdit={onEdit} />);
    expect(screen.queryByText("Edit household")).toBeNull();
  });

  it("shows the records notices, and the hide controls to the household's primary or spouse only", async () => {
    const hide = jest.fn();
    const slots = { h1: { address: { state: "hidden" as const }, anniversary: { state: "unavailable" as const } } };
    const children = { ben: { grade: { state: "unavailable" as const } } };
    const noGrade = {
      ...household,
      family_members_list: household.family_members_list.map((fm) => (fm.id === "ben" ? { ...fm, graduation_year: null } : fm)),
    };
    const mine = await render(
      <HouseholdDetail household={noGrade} {...props} controls={controls(live({ households: slots, children, canHide: { person: null, household: "h1" } }), hide)} />,
    );
    expect(screen.getByText("Address — not shown in the directory")).toBeTruthy();
    expect(screen.getByText("Anniversary — Not available right now")).toBeTruthy();
    expect(screen.getByText("Grade — Not available right now")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Show again: address"));
    expect(hide).toHaveBeenCalledWith("address", false);
    expect(screen.queryByLabelText("Show again: anniversary")).toBeNull();
    await mine.unmount();

    await render(<HouseholdDetail household={noGrade} {...props} controls={controls(live({ households: slots, children }))} />);
    expect(screen.queryByText(/Address —/)).toBeNull();
  });
});

describe("Message on a person's entry", () => {
  it("shows Message when the entry is given something to start", async () => {
    const onMessage = jest.fn();
    await render(<PersonDetail person={olivia} household={null} viewerId="henry" controls={null} onMessage={onMessage} />);
    await fireEvent.press(screen.getByTestId("person-message"));
    expect(onMessage).toHaveBeenCalledTimes(1);
  });

  it("has no Message button otherwise", async () => {
    await render(<PersonDetail person={olivia} household={null} viewerId="henry" controls={null} />);
    expect(screen.queryByTestId("person-message")).toBeNull();
  });
});

describe("Member since and Joined two42", () => {
  const dates = { since: { year: 2015, month: 9, day: 4 }, origin: null, changedBy: null, joined: null };

  it("shows the month and year, never the day", async () => {
    await render(<PersonDetail person={olivia} household={null} viewerId="henry" controls={null} dates={dates} />);
    expect(screen.getByText("Member since Sep 2015")).toBeTruthy();
    expect(screen.queryByText(/Joined two42/)).toBeNull();
    expect(screen.queryByText("No contact details shared.")).toBeNull();
  });

  it("adds Joined two42 when the data holds it, which it does for a leader alone", async () => {
    await render(
      <PersonDetail person={olivia} household={null} viewerId="henry" controls={null} dates={{ ...dates, joined: { year: 2026, month: 10 } }} />,
    );
    expect(screen.getByText("Joined two42 Oct 2026")).toBeTruthy();
  });

  it("shows neither without dates, and neither for someone hidden even when dates are passed", async () => {
    const first = await render(<PersonDetail person={olivia} household={null} viewerId="henry" controls={null} />);
    expect(screen.queryByText(/Member since/)).toBeNull();
    await first.unmount();
    const hidden = { ...olivia, hidden: true } as DirectoryPerson;
    await render(
      <PersonDetail person={hidden} household={null} viewerId="henry" controls={null} dates={{ ...dates, joined: { year: 2026, month: 10 } }} />,
    );
    expect(screen.queryByText(/Member since/)).toBeNull();
    expect(screen.queryByText(/Joined two42/)).toBeNull();
  });
});

describe("the Family section", () => {
  const ruth = { id: "ruth", first_name: "Ruth", last_name: "Faker", preferred_name: null, suffix: null, label: "Parent" };

  it("shows on an entry with nothing else, and not at all without a relative", async () => {
    const shown = await render(<PersonDetail person={henry} controls={null} household={null} relatives={[ruth]} />);
    expect(screen.getByText("FAMILY")).toBeTruthy();
    expect(screen.getByText("Ruth Faker")).toBeTruthy();
    await shown.rerender(<PersonDetail person={henry} controls={null} household={null} />);
    expect(screen.queryByText("FAMILY")).toBeNull();
  });
});
