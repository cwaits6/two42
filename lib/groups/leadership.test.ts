import { describe, expect, it } from "vitest";
import { withListedPeople } from "@/lib/groups/leadership";
import { hiddenById } from "@/lib/people/hiddenPeople";
import { hiddenPerson } from "@/lib/people/testPeople";
import type { ClassTeacherWithProfile } from "@/lib/types";

const row = (profile_id: string, profiles: object | null) =>
  ({ profile_id, title: "Teacher", bio: "", profiles }) as unknown as ClassTeacherWithProfile;

describe("withListedPeople", () => {
  it("names a hidden person and leaves out their own title, whoever is looking", () => {
    const hidden = hiddenById([hiddenPerson("h1"), hiddenPerson("h2")]);
    const [filled, readable, listed] = withListedPeople(
      [row("h1", null), row("h2", { first_name: "Hana", title: "Dr." }), row("p1", { first_name: "Ann", title: "Dr." })],
      hidden,
    );
    expect(filled).toMatchObject({ title: "Teacher", profiles: { first_name: "Hana", title: null } });
    expect(readable.profiles?.title).toBeNull();
    expect(listed.profiles?.title).toBe("Dr.");
  });
});
