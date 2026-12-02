// Hand copy of supabase/seed.sql for the demo backend, checked against it by
// seedPeople.test.ts: the seeded households, people and groups. Group A's id
// is a migration-made value in a real database, so it is fixed here.
import type { DemoGroup, DemoHousehold, DemoPerson } from "./types";

/** Every seeded account's password. */
export const SEED_PASSWORD = "password123";

export const DEMO_GROUPS: DemoGroup[] = [
  { id: "c0000000-0000-0000-0000-00000000000a", name: "Group A", description: "Meets Thursday evenings." },
  { id: "c0000000-0000-0000-0000-00000000000b", name: "Group B", description: "Meets Tuesday evenings." },
  { id: "c0000000-0000-0000-0000-00000000000c", name: "Group C", description: "Meets Sunday afternoons." },
];

export const DEMO_HOUSEHOLDS: DemoHousehold[] = [
  { id: "f0000000-0000-0000-0000-000000000001", family_name: "Sampleton", address_line1: "101 Example Street", city: "Springfield", state: "IL", postal_code: "62701", phone_home: "555-0101" },
  { id: "f0000000-0000-0000-0000-000000000002", family_name: "Fakeworth", address_line1: "202 Example Avenue", city: "Springfield", state: "IL", postal_code: "62701", phone_home: "555-0102" },
  { id: "f0000000-0000-0000-0000-000000000003", family_name: "Placeholder", address_line1: "303 Example Lane", city: "Springfield", state: "IL", postal_code: "62702", phone_home: null },
  { id: "f0000000-0000-0000-0000-000000000004", family_name: "Testwell", address_line1: "404 Example Court", city: "Springfield", state: "IL", postal_code: "62702", phone_home: "555-0104" },
  { id: "f0000000-0000-0000-0000-000000000005", family_name: "Mockingham", address_line1: "505 Example Drive", city: "Springfield", state: "IL", postal_code: "62703", phone_home: "555-0105" },
  { id: "f0000000-0000-0000-0000-000000000006", family_name: "Dummyfield", address_line1: "606 Example Road", city: "Springfield", state: "IL", postal_code: "62703", phone_home: "555-0106" },
  { id: "f0000000-0000-0000-0000-000000000007", family_name: "Seedly", address_line1: "707 Example Place", city: "Springfield", state: "IL", postal_code: "62704", phone_home: "555-0107" },
  { id: "f0000000-0000-0000-0000-000000000008", family_name: "Fixtureton", address_line1: "808 Example Circle", city: "Springfield", state: "IL", postal_code: "62704", phone_home: "555-0108" },
  { id: "f0000000-0000-0000-0000-000000000009", family_name: "Loremsworth", address_line1: "909 Example Way", city: "Springfield", state: "IL", postal_code: "62705", phone_home: "555-0109" },
  { id: "f0000000-0000-0000-0000-000000000010", family_name: "Demoski", address_line1: "1010 Example Trail", city: "Springfield", state: "IL", postal_code: "62705", phone_home: null },
  { id: "f0000000-0000-0000-0000-000000000011", family_name: "Stubbins", address_line1: "1111 Example Parkway", city: "Springfield", state: "IL", postal_code: "62706", phone_home: "555-0111" },
  { id: "f0000000-0000-0000-0000-000000000012", family_name: "Nullington", address_line1: "1212 Example Terrace", city: "Springfield", state: "IL", postal_code: "62706", phone_home: "555-0112" },
];

export const DEMO_PEOPLE: DemoPerson[] = [
  { id: "a0000000-0000-0000-0000-000000000101", first_name: "Ava", last_name: "Sampleton", relationship: "primary", family_id: "f0000000-0000-0000-0000-000000000001", email: "ava.sampleton@example.test", birth_month: 3, birth_day: 14, groups: [{id: "c0000000-0000-0000-0000-00000000000a", leader: false}] },
  { id: "a0000000-0000-0000-0000-000000000102", first_name: "Noah", last_name: "Sampleton", relationship: "spouse", family_id: "f0000000-0000-0000-0000-000000000001", email: "noah.sampleton@example.test", birth_month: 11, birth_day: 2, groups: [{id: "c0000000-0000-0000-0000-00000000000a", leader: false}] },
  { id: "d0000000-0000-0000-0000-000000000003", first_name: "Lily", last_name: "Sampleton", relationship: "child", family_id: "f0000000-0000-0000-0000-000000000001", email: null, birth_month: 7, birth_day: 19, groups: [] },
  { id: "d0000000-0000-0000-0000-000000000004", first_name: "Max", last_name: "Sampleton", relationship: "child", family_id: "f0000000-0000-0000-0000-000000000001", email: null, birth_month: 1, birth_day: 8, groups: [] },
  { id: "a0000000-0000-0000-0000-000000000105", first_name: "Mia", last_name: "Fakeworth", relationship: "primary", family_id: "f0000000-0000-0000-0000-000000000002", email: "mia.fakeworth@example.test", birth_month: 5, birth_day: 30, groups: [{id: "c0000000-0000-0000-0000-00000000000a", leader: false}] },
  { id: "d0000000-0000-0000-0000-000000000006", first_name: "Liam", last_name: "Fakeworth", relationship: "spouse", family_id: "f0000000-0000-0000-0000-000000000002", email: null, birth_month: 8, birth_day: 12, groups: [] },
  { id: "d0000000-0000-0000-0000-000000000007", first_name: "Ella", last_name: "Fakeworth", relationship: "child", family_id: "f0000000-0000-0000-0000-000000000002", email: null, birth_month: 12, birth_day: 25, groups: [] },
  { id: "a0000000-0000-0000-0000-000000000108", first_name: "Ethan", last_name: "Placeholder", relationship: "primary", family_id: "f0000000-0000-0000-0000-000000000003", email: "ethan.placeholder@example.test", birth_month: 9, birth_day: 9, groups: [{id: "c0000000-0000-0000-0000-00000000000a", leader: false}] },
  { id: "a0000000-0000-0000-0000-000000000109", first_name: "Grace", last_name: "Testwell", relationship: "primary", family_id: "f0000000-0000-0000-0000-000000000004", email: "grace.testwell@example.test", birth_month: 2, birth_day: 27, groups: [{id: "c0000000-0000-0000-0000-00000000000a", leader: false}] },
  { id: "a0000000-0000-0000-0000-000000000110", first_name: "Owen", last_name: "Testwell", relationship: "spouse", family_id: "f0000000-0000-0000-0000-000000000004", email: "owen.testwell@example.test", birth_month: 6, birth_day: 15, groups: [{id: "c0000000-0000-0000-0000-00000000000a", leader: false}] },
  { id: "a0000000-0000-0000-0000-000000000111", first_name: "Henry", last_name: "Mockingham", relationship: "primary", family_id: "f0000000-0000-0000-0000-000000000005", email: "henry.mockingham@example.test", birth_month: 4, birth_day: 4, groups: [{id: "c0000000-0000-0000-0000-00000000000a", leader: false}, {id: "c0000000-0000-0000-0000-00000000000b", leader: false}] },
  { id: "a0000000-0000-0000-0000-000000000112", first_name: "Chloe", last_name: "Mockingham", relationship: "spouse", family_id: "f0000000-0000-0000-0000-000000000005", email: "chloe.mockingham@example.test", birth_month: 10, birth_day: 21, groups: [{id: "c0000000-0000-0000-0000-00000000000a", leader: false}, {id: "c0000000-0000-0000-0000-00000000000b", leader: false}] },
  { id: "d0000000-0000-0000-0000-000000000013", first_name: "Jack", last_name: "Mockingham", relationship: "child", family_id: "f0000000-0000-0000-0000-000000000005", email: null, birth_month: 3, birth_day: 3, groups: [] },
  { id: "d0000000-0000-0000-0000-000000000014", first_name: "Sophie", last_name: "Mockingham", relationship: "child", family_id: "f0000000-0000-0000-0000-000000000005", email: null, birth_month: 8, birth_day: 30, groups: [] },
  { id: "d0000000-0000-0000-0000-000000000015", first_name: "Ben", last_name: "Mockingham", relationship: "child", family_id: "f0000000-0000-0000-0000-000000000005", email: null, birth_month: 11, birth_day: 11, groups: [] },
  { id: "a0000000-0000-0000-0000-000000000116", first_name: "Zoe", last_name: "Dummyfield", relationship: "primary", family_id: "f0000000-0000-0000-0000-000000000006", email: "zoe.dummyfield@example.test", birth_month: 7, birth_day: 7, groups: [{id: "c0000000-0000-0000-0000-00000000000b", leader: true}] },
  { id: "a0000000-0000-0000-0000-000000000117", first_name: "Caleb", last_name: "Dummyfield", relationship: "spouse", family_id: "f0000000-0000-0000-0000-000000000006", email: "caleb.dummyfield@example.test", birth_month: 1, birth_day: 23, groups: [{id: "c0000000-0000-0000-0000-00000000000b", leader: false}] },
  { id: "a0000000-0000-0000-0000-000000000118", first_name: "Isaac", last_name: "Seedly", relationship: "primary", family_id: "f0000000-0000-0000-0000-000000000007", email: "isaac.seedly@example.test", birth_month: 12, birth_day: 1, groups: [{id: "c0000000-0000-0000-0000-00000000000b", leader: false}] },
  { id: "d0000000-0000-0000-0000-000000000019", first_name: "Nora", last_name: "Seedly", relationship: "spouse", family_id: "f0000000-0000-0000-0000-000000000007", email: null, birth_month: 4, birth_day: 18, groups: [] },
  { id: "a0000000-0000-0000-0000-000000000120", first_name: "Ruth", last_name: "Fixtureton", relationship: "primary", family_id: "f0000000-0000-0000-0000-000000000008", email: "ruth.fixtureton@example.test", birth_month: 10, birth_day: 5, groups: [{id: "c0000000-0000-0000-0000-00000000000b", leader: false}] },
  { id: "a0000000-0000-0000-0000-000000000121", first_name: "Leo", last_name: "Loremsworth", relationship: "primary", family_id: "f0000000-0000-0000-0000-000000000009", email: "leo.loremsworth@example.test", birth_month: 6, birth_day: 6, groups: [{id: "c0000000-0000-0000-0000-00000000000b", leader: false}, {id: "c0000000-0000-0000-0000-00000000000c", leader: false}] },
  { id: "a0000000-0000-0000-0000-000000000122", first_name: "Hannah", last_name: "Loremsworth", relationship: "spouse", family_id: "f0000000-0000-0000-0000-000000000009", email: "hannah.loremsworth@example.test", birth_month: 9, birth_day: 28, groups: [{id: "c0000000-0000-0000-0000-00000000000b", leader: false}, {id: "c0000000-0000-0000-0000-00000000000c", leader: false}] },
  { id: "d0000000-0000-0000-0000-000000000023", first_name: "Eli", last_name: "Loremsworth", relationship: "child", family_id: "f0000000-0000-0000-0000-000000000009", email: null, birth_month: 2, birth_day: 2, groups: [] },
  { id: "a0000000-0000-0000-0000-000000000124", first_name: "Amelia", last_name: "Demoski", relationship: "primary", family_id: "f0000000-0000-0000-0000-000000000010", email: "amelia.demoski@example.test", birth_month: 8, birth_day: 8, groups: [{id: "c0000000-0000-0000-0000-00000000000c", leader: true}] },
  { id: "a0000000-0000-0000-0000-000000000125", first_name: "Oliver", last_name: "Stubbins", relationship: "primary", family_id: "f0000000-0000-0000-0000-000000000011", email: "oliver.stubbins@example.test", birth_month: 5, birth_day: 5, groups: [{id: "c0000000-0000-0000-0000-00000000000c", leader: false}] },
  { id: "a0000000-0000-0000-0000-000000000126", first_name: "Ivy", last_name: "Stubbins", relationship: "spouse", family_id: "f0000000-0000-0000-0000-000000000011", email: "ivy.stubbins@example.test", birth_month: 3, birth_day: 31, groups: [{id: "c0000000-0000-0000-0000-00000000000c", leader: false}] },
  { id: "d0000000-0000-0000-0000-000000000027", first_name: "June", last_name: "Stubbins", relationship: "child", family_id: "f0000000-0000-0000-0000-000000000011", email: null, birth_month: 6, birth_day: 21, groups: [] },
  { id: "d0000000-0000-0000-0000-000000000028", first_name: "Theo", last_name: "Stubbins", relationship: "child", family_id: "f0000000-0000-0000-0000-000000000011", email: null, birth_month: 10, birth_day: 10, groups: [] },
  { id: "a0000000-0000-0000-0000-000000000129", first_name: "Walter", last_name: "Nullington", relationship: "primary", family_id: "f0000000-0000-0000-0000-000000000012", email: "walter.nullington@example.test", birth_month: 1, birth_day: 1, groups: [{id: "c0000000-0000-0000-0000-00000000000c", leader: false}] },
  { id: "d0000000-0000-0000-0000-000000000030", first_name: "Edith", last_name: "Nullington", relationship: "spouse", family_id: "f0000000-0000-0000-0000-000000000012", email: null, birth_month: 12, birth_day: 12, groups: [] },
];
