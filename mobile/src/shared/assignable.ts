// Copied from lib/serving/assignable.ts in the web app; keep the two in step.
import { coupleName, personName, spouseFirstName } from "./servingDisplay";

/** Someone Who's serving? can put on a date, as the dialog needs them. */
export interface AssignableMember {
  id: string;
  name: string;
  hasLogin: boolean;
  /** The name "Just Ben" uses. */
  firstName: string;
  /** Lowercased "first last" forms the person goes by, for matching a typed name. */
  nameKeys: string[];
  /** Their spouse on the same team, when there is one. */
  spouse?: { id: string; firstName: string; coupleName: string };
}

interface AssignablePerson {
  id: string;
  first_name: string | null;
  last_name: string | null;
  preferred_name: string | null;
  suffix?: string | null;
  has_login?: boolean;
}

const key = (first: string | null | undefined, last: string | null | undefined) =>
  `${first?.trim() ?? ""} ${last?.trim() ?? ""}`.toLowerCase();

export function toAssignable(person: AssignablePerson, spouse?: AssignablePerson): AssignableMember {
  const keys = [person.first_name, person.preferred_name]
    .filter((first) => first?.trim())
    .map((first) => key(first, person.last_name));
  return {
    id: person.id,
    name: personName(person),
    hasLogin: person.has_login !== false,
    firstName: spouseFirstName(person),
    nameKeys: [...new Set(keys)],
    spouse: spouse && {
      id: spouse.id,
      firstName: spouseFirstName(spouse),
      coupleName: coupleName(person, spouse),
    },
  };
}

/** The people whose name is the one typed: first or preferred name with the last name, any case. */
export function matchingName(people: AssignableMember[], firstName: string, lastName: string): AssignableMember[] {
  if (!firstName.trim() || !lastName.trim()) return [];
  const typed = key(firstName, lastName);
  return people.filter((p) => p.nameKeys.includes(typed));
}

/** Whether two lists name the same people, in any order. */
export function samePeople(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((id) => b.includes(id));
}
