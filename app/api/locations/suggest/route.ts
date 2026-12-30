import { createAttemptLimiter } from "@/lib/attemptLimit";
import { suggestLocations } from "@/lib/events/locationLookup";
import { isUuid } from "@/lib/groups/active";
import { answer, isRecord, lookupRequest } from "../caller";

const limiter = createAttemptLimiter({ limit: 60, windowMs: 60_000 });

function parse(body: unknown): { input: string; session: string } | null {
  if (!isRecord(body)) return null;
  const { input, session } = body;
  if (typeof input !== "string" || typeof session !== "string" || !isUuid(session)) return null;
  const typed = input.trim();
  return typed.length >= 3 && typed.length <= 200 ? { input: typed, session } : null;
}

/** Address suggestions for the Location field, on the website and in the phone app. A Google failure answers an empty list. */
export async function POST(request: Request) {
  const asked = await lookupRequest(request, parse, limiter);
  if (!asked.ok) return asked.response;
  return answer({ suggestions: await suggestLocations(asked.body.input, asked.body.session) });
}
