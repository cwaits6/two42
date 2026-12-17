import type { ChatPerson } from "@/data/messages/types";

export type MentionQuery = { start: number; query: string };

/**
 * The @-word the caret is in, for offering people: the @ starts the text or
 * follows a space, and nothing typed after it has ended the name yet.
 */
export function mentionQuery(text: string, caret: number): MentionQuery | null {
  const before = text.slice(0, caret);
  const at = before.lastIndexOf("@");
  if (at < 0) return null;
  if (at > 0 && !/\s/.test(before[at - 1])) return null;
  const query = before.slice(at + 1);
  if (query.includes("\n") || query.length > 40) return null;
  return { start: at, query };
}

/** The people whose name starts with what was typed, or has a word that does. */
export function mentionSuggestions(people: readonly ChatPerson[], query: string, limit = 5): ChatPerson[] {
  const wanted = query.trim().toLowerCase();
  return people
    .filter((person) => !person.deleted)
    .filter((person) => {
      if (!wanted) return true;
      const name = person.name.toLowerCase();
      return name.startsWith(wanted) || name.split(/\s+/).some((word) => word.startsWith(wanted));
    })
    .slice(0, limit);
}

/** The text with the open @-word replaced by the person's name, and where the caret goes. */
export function insertMention(text: string, caret: number, open: MentionQuery, person: ChatPerson): { text: string; caret: number } {
  const mention = `@${person.name} `;
  return { text: text.slice(0, open.start) + mention + text.slice(caret), caret: open.start + mention.length };
}

// A longer name is tried first, so "@Ann Lee" is never read as "@Ann".
const longestFirst = (people: readonly ChatPerson[]) => [...people].sort((a, b) => b.name.length - a.name.length);

export type TextRun = { text: string; mention: boolean };

/** The text cut into plain runs and the @names of the listed people. */
export function mentionRuns(text: string, people: readonly ChatPerson[]): TextRun[] {
  const names = longestFirst(people).map((person) => `@${person.name}`);
  const runs: TextRun[] = [];
  let plain = "";
  let at = 0;
  while (at < text.length) {
    const name = text[at] === "@" ? names.find((candidate) => text.startsWith(candidate, at)) : undefined;
    if (name) {
      if (plain) runs.push({ text: plain, mention: false });
      plain = "";
      runs.push({ text: name, mention: true });
      at += name.length;
    } else {
      plain += text[at];
      at += 1;
    }
  }
  if (plain) runs.push({ text: plain, mention: false });
  return runs;
}

/** The ids of the people the text still names, so a mention deleted while editing is not sent. */
export function mentionedIds(text: string, people: readonly ChatPerson[]): string[] {
  const named = new Set(mentionRuns(text, people).filter((run) => run.mention).map((run) => run.text.slice(1)));
  return people.filter((person) => named.has(person.name)).map((person) => person.id);
}
