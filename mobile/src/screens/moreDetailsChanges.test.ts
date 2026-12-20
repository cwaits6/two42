import type { OwnProfile } from "@/data/types";

import { changedDetails } from "./moreDetailsChanges";

const stored = {
  phonetic_first_name: "shi-VAWN",
  phonetic_last_name: null,
  work_email: "s@work.example.test",
  website_url: null,
  website_kind: null,
  social_profiles: { instagram: "sio" },
} as OwnProfile;

describe("changedDetails", () => {
  it("sends only the details that changed, a removed one as no value", () => {
    expect(
      changedDetails(
        {
          phonetic_first_name: "shi-VAWN",
          phonetic_last_name: null,
          work_email: null,
          website_url: "https://sio.example.test",
          website_kind: "website",
          social_profiles: { instagram: "sio" },
        },
        stored,
      ),
    ).toEqual({ work_email: null, website_url: "https://sio.example.test", website_kind: "website" });
  });
});
