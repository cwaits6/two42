import { render, screen } from "@testing-library/react-native";

import type { OwnProfile, Viewer } from "@/data/types";

import { ProfileEditForm } from "./ProfileEditForm";

const viewer: Viewer = {
  userId: "u1",
  orgId: "o1",
  role: "member",
  setupCompleted: true,
  firstName: "Riley",
  preferredName: null,
  lastName: "Sampleton",
  suffix: null,
  timeZone: "America/Chicago",
  churchName: "Sample Organization",
};

jest.mock("expo-symbols", () => ({ SymbolView: () => null }));
jest.mock("@/member/MemberContext", () => ({ useViewer: () => viewer, useMember: () => ({ reload: jest.fn() }) }));
jest.mock("@/data/photoLinks", () => ({ usePhotoLink: () => null, photoLinks: { forget: jest.fn() } }));
jest.mock("@/services", () => ({ backend: {} }));

const profile = {
  id: "u1",
  first_name: "Riley",
  last_name: "Sampleton",
  preferred_name: null,
  phone_mobile: null,
  phone_home: null,
  phone_work: null,
  birth_month: null,
  birth_day: null,
  birth_year: null,
  occupation: null,
  employer: null,
  family_id: null,
  relationship: "primary",
  hide_email: false,
  is_unlisted: false,
  gender: null,
  avatar_url: null,
} as OwnProfile;

describe("the profile form's lines about gender", () => {
  it("says how gender shows in the directory, in the notice above the fields and under Gender", async () => {
    await render(
      <ProfileEditForm
        profile={profile}
        email="riley.sampleton@example.test"
        household={null}
        records={null}
        save={jest.fn()}
        onDone={jest.fn()}
        onChanged={jest.fn()}
      />,
    );
    expect(
      screen.getByText(
        /Title isn’t shown there\. Gender shows only as Son or Daughter, for someone listed as a child in a\s+household or under Family\. Leave out anything you don’t want shown\./,
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        /^Lets people filter the directory by Male or Female\. Someone listed as a child in a household or under\s+Family shows as Son or Daughter\.$/,
      ),
    ).toBeTruthy();
    expect(screen.getByText("Your family links don't show while you are hidden.")).toBeTruthy();
    expect(screen.queryByText(/gender aren’t shown|It isn’t shown/)).toBeNull();
  });
});
