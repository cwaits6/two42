import type { ChatPerson } from "@/data/messages/types";

/** The first letters of the first and last words of a name. */
export function nameInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "";
  const first = [...words[0]][0] ?? "";
  const last = words.length > 1 ? ([...words[words.length - 1]][0] ?? "") : "";
  return (first + last).toUpperCase();
}

export function personById(people: readonly ChatPerson[], id: string): ChatPerson | undefined {
  return people.find((person) => person.id === id);
}
