import { NextResponse } from "next/server";

// Read per request, so a deployment picks up APPLE_TEAM_ID without a rebuild.
export const dynamic = "force-dynamic";

/** An Apple Developer team id: ten capitals and digits. */
const TEAM_ID = /^[A-Z0-9]{10}$/;

/** The phone app's store build and its development build, which open the same links. */
const BUNDLE_IDS = ["app.two42.mobile", "app.two42.mobile.dev"];

/**
 * The only paths the phone app opens; every other link stays on the web. The
 * first match wins, so each exclusion comes before the path it narrows.
 */
const APP_LINK_COMPONENTS = [
  { "/": "/join/family/*", comment: "Household invite" },
  { "/": "/join/*", comment: "Group invite" },
  { "/": "/setup-account", comment: "Account setup email" },
  { "/": "/g/*/calendar/new", exclude: true, comment: "Add an event stays on the web" },
  { "/": "/g/*/calendar/*/*", exclude: true, comment: "Edit an event stays on the web" },
  { "/": "/g/*/calendar/*", comment: "An event" },
  { "/": "/g/*/announcements", comment: "Announcements, and one announcement by its #id" },
  { "/": "/g/*/serving/*/*", exclude: true },
  { "/": "/g/*/serving/*", comment: "A serving team" },
  { "/": "/serving/go", comment: "A serving email's sign-up and cancel buttons" },
];

/**
 * GET /.well-known/apple-app-site-association — tells iOS which of this
 * host's links open the phone app, and that the app may make and use a
 * passkey for this host and fill a password saved for it: a Messages key from
 * an earlier version of the app. Served on the canonical host only: the public
 * host redirects every other path to it, and iOS refuses an
 * association behind a redirect. Without APPLE_TEAM_ID it is a 404, so an
 * install with no phone app of its own associates nothing.
 */
export function GET() {
  const team = process.env.APPLE_TEAM_ID?.trim() ?? "";
  if (!TEAM_ID.test(team)) return new NextResponse("Not Found", { status: 404 });
  const appIDs = BUNDLE_IDS.map((id) => `${team}.${id}`);
  return NextResponse.json(
    {
      applinks: {
        details: [{ appIDs, components: APP_LINK_COMPONENTS }],
      },
      webcredentials: { apps: appIDs },
    },
    { headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=3600" } },
  );
}
