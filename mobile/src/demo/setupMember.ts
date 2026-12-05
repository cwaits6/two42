// A member only the demo backend has: approved, in Group A, and with
// first-time setup still to do, so the simulator flow can walk it. Kept out
// of seedPeople.ts, which is a copy of supabase/seed.sql. Their last name is
// a seeded household's, so Find my household has one to offer.
import { DEMO_GROUPS } from "./seedPeople";

export const DEMO_SETUP_MEMBER = {
  id: "a0000000-0000-0000-0000-000000000199",
  first_name: "Riley",
  last_name: "Sampleton",
  email: "riley.sampleton@example.test",
  groups: [{ id: DEMO_GROUPS[0].id, leader: false }],
};
