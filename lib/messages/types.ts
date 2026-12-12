import type { Database } from "@/lib/supabase/database.types";

type Functions = Database["public"]["Functions"];

// The generator types every column of a `returns table (...)` function as
// non-null, and SQL has no way to say otherwise. Read these RPCs through these
// rows instead of the generated Returns.

/** A row of conversation_list(). The nullable fields are null for an empty chat, a group or team chat, or a conversation never read. */
export type ConversationListRow = Omit<
  Functions["conversation_list"]["Returns"][number],
  "name" | "group_id" | "team_id" | "other_profile_id" | "last_message_at" | "last_read_at"
> & {
  name: string | null;
  group_id: string | null;
  team_id: string | null;
  other_profile_id: string | null;
  last_message_at: string | null;
  last_read_at: string | null;
};

/** A row of reported_message_context(). author_id is null once the author's account is deleted; deleted_at is null for a live message. */
export type ReportedMessageContextRow = Omit<
  Functions["reported_message_context"]["Returns"][number],
  "author_id" | "deleted_at"
> & {
  author_id: string | null;
  deleted_at: string | null;
};
