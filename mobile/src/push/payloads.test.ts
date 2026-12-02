import { readFileSync } from "fs";
import { pathToFileURL } from "url";

import payloads from "./payloads.json";
import { type PushPayload, pushTarget } from "./routing";

// The sender's Deno tests build these same payloads, from
// supabase/functions/tests/push-payloads_test.ts.
const examples: Record<PushPayload["kind"], PushPayload> = {
  event_reminder: { ...payloads.event_reminder, kind: "event_reminder" },
  announcement: { ...payloads.announcement, kind: "announcement" },
};

const REPO = new URL("../../../", pathToFileURL(`${__dirname}/`));
const SENDER = "supabase/functions/_shared/expo-push.ts";
const APP = "mobile/src/push/routing.ts";

const read = (path: string) => readFileSync(new URL(path, REPO), "utf8");

/** The union's members as written, with its declaration dropped. */
const members = (declaration: RegExp, path: string) => declaration.exec(read(path))?.[1];

describe("the push payloads the sender writes", () => {
  it("holds one example of each kind, as the sender builds it", () => {
    expect(payloads).toEqual(examples);
  });

  it("opens the event for the event_reminder example", () => {
    const { groupId, eventId } = payloads.event_reminder;
    expect(pushTarget(payloads.event_reminder)).toBe(`/g/${groupId}/calendar/${eventId}`);
  });

  it("opens the announcement for the announcement example", () => {
    const { groupId, announcementId } = payloads.announcement;
    expect(pushTarget(payloads.announcement)).toBe(`/g/${groupId}/announcements/${announcementId}`);
  });

  it.each(Object.entries(payloads))("opens a screen for the %s example", (_kind, payload) => {
    expect(pushTarget(payload)).not.toBeNull();
  });

  it(`PushPayload in ${APP} matches PushData in ${SENDER}`, () => {
    const sent = members(/^export type PushData =([\s\S]+?);$/m, SENDER);
    expect(sent).toBeDefined();
    expect(members(/^export type PushPayload =([\s\S]+?);$/m, APP)).toBe(sent);
  });

  it("runs the app's checks when the sender changes", () => {
    expect(read(".github/workflows/mobile.yml").split(`- "${SENDER}"`)).toHaveLength(3);
  });
});
