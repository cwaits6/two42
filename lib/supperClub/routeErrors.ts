import { NextResponse } from "next/server";

/**
 * The answer for a refusal the Supper club migration raises, by its SQLSTATE,
 * or null for any other failure, which the caller logs as a server error.
 */
export function supperClubRefusal(error: { code?: string }): NextResponse | null {
  switch (error.code) {
    case "SC001":
    case "42501":
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    case "SC002":
      return NextResponse.json({ error: "Check the tables and try again." }, { status: 400 });
    case "SC003":
      return NextResponse.json({ error: "The rotation has changed. Refresh and try again." }, { status: 409 });
    case "SC004":
      return NextResponse.json({ error: "Choose a date and time within the rotation that hasn't passed." }, { status: 400 });
    case "SC005":
      return NextResponse.json({ error: "Suppers that have happened keep their tables and hosts." }, { status: 400 });
    case "SC006":
      return NextResponse.json(
        { error: "The tables changed since you confirmed them. Check them and publish again.", tablesChanged: true },
        { status: 409 }
      );
    default:
      return null;
  }
}

/** What a move says when the database refuses it with SC005: the supper's start has passed. */
export const SUPPER_HAPPENED = "This supper has already happened, so it can't be moved.";
/** What moving or deleting a rotation date says when one of its suppers has happened. */
export const DATE_HAPPENED = "A date whose suppers have happened stays.";

export function serverError(): NextResponse {
  return NextResponse.json({ error: "Something went wrong" }, { status: 500 });
}

/** An ISO instant from a request body, or null. */
export function instantFrom(body: unknown): string | null {
  const value = (body as { startsAt?: unknown } | null)?.startsAt;
  if (typeof value !== "string") return null;
  const time = Date.parse(value);
  return Number.isNaN(time) ? null : new Date(time).toISOString();
}
