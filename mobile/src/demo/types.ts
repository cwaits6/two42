import type { FamilyMemberRelationship } from "../data/types";

export type DemoGroup = { id: string; name: string; description: string };

export type DemoHousehold = {
  id: string;
  family_name: string;
  address_line1: string;
  city: string;
  state: string;
  postal_code: string;
  phone_home: string | null;
};

export type DemoPerson = {
  id: string;
  first_name: string;
  last_name: string;
  relationship: FamilyMemberRelationship;
  family_id: string;
  /** Null for a person listed on a household without an account. */
  email: string | null;
  birth_month: number;
  birth_day: number;
  groups: { id: string; leader: boolean }[];
};
