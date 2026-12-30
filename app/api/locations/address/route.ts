import { createAttemptLimiter } from "@/lib/attemptLimit";
import { locationAddress } from "@/lib/events/locationLookup";
import { isUuid } from "@/lib/groups/active";
import { answer, isRecord, lookupRequest } from "../caller";

const limiter = createAttemptLimiter({ limit: 20, windowMs: 60_000 });
// No length cap: Google sets no maximum for a place ID.
const PLACE_ID = /^[A-Za-z0-9_-]+$/;

function parse(body: unknown): { id: string; session: string } | null {
  if (!isRecord(body)) return null;
  const { id, session } = body;
  if (typeof id !== "string" || !PLACE_ID.test(id)) return null;
  return typeof session === "string" && isUuid(session) ? { id, session } : null;
}

/** The full address of the suggestion a host chose, on the website or in the phone app. Null when Google cannot give it. */
export async function POST(request: Request) {
  const asked = await lookupRequest(request, parse, limiter);
  if (!asked.ok) return asked.response;
  return answer({ address: await locationAddress(asked.body.id, asked.body.session) });
}
