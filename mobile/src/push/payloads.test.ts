import { readFileSync } from "fs";
import { pathToFileURL } from "url";

import payloads from "./payloads.json";
import { pushTarget } from "./routing";
import { unwatched } from "../workflowPaths";

const REPO = new URL("../../../", pathToFileURL(`${__dirname}/`));
const SENDER = "supabase/functions/_shared/expo-push.ts";
const APP = "mobile/src/push/routing.ts";

const read = (path: string) => readFileSync(new URL(path, REPO), "utf8");

/**
 * The members of the exported union `name` as written, with its declaration dropped. The statement
 * ends at a `;` that closes a line and is followed by a line that is not indented, so a member
 * that ends its own line with `;` does not cut the match short.
 */
const members = (name: string, source: string) => {
  const declaration = `export type ${name} =`;
  const at = source.startsWith(declaration) ? 0 : source.indexOf(`\n${declaration}`) + 1;
  if (at === 0 && !source.startsWith(declaration)) return undefined;
  return /^([\s\S]+?);\n(?![ \t])/.exec(source.slice(at + declaration.length))?.[1];
};

describe("the push payloads the sender writes", () => {
  it("opens the event for the event_reminder example", () => {
    const { groupId, eventId, occurrence, messageId } = payloads.event_reminder;
    expect(pushTarget(payloads.event_reminder)).toBe(`/g/${groupId}/calendar/${eventId}?occurrence=${encodeURIComponent(occurrence)}&message=${messageId}`);
  });

  it("opens the announcement for the announcement example", () => {
    const { groupId, announcementId } = payloads.announcement;
    expect(pushTarget(payloads.announcement)).toBe(`/g/${groupId}/announcements/${announcementId}`);
  });

  it("opens the conversation for the message example", () => {
    const group = "c0000000-0000-0000-0000-00000000000b";
    expect(pushTarget(payloads.message, group)).toBe(`/g/${group}/messages/${payloads.message.conversationId}`);
  });

  it("opens the team's Serving page for the serving example", () => {
    const { groupId, teamId } = payloads.serving;
    expect(pushTarget(payloads.serving)).toBe(`/g/${groupId}/group/serving/${teamId}`);
  });

  it("opens My profile for the family_request example", () => {
    expect(pushTarget(payloads.family_request)).toBe("/profile/my-profile");
  });

  it("opens the team's page for the team_request example", () => {
    const { groupId, teamId } = payloads.team_request;
    expect(pushTarget(payloads.team_request)).toBe(`/g/${groupId}/group/serving/${teamId}?fallback=serving`);
  });

  it("opens the Supper club page for the supper_club example", () => {
    expect(pushTarget(payloads.supper_club)).toBe(`/g/${payloads.supper_club.groupId}/group/supper-club`);
  });

  it.each(Object.entries(payloads))("opens a screen for the %s example", (_kind, payload) => {
    expect(pushTarget(payload, "c0000000-0000-0000-0000-00000000000b")).not.toBeNull();
  });

  it(`PushPayload in ${APP} matches PushData in ${SENDER}`, () => {
    const sent = members("PushData", read(SENDER));
    expect(sent).toBeDefined();
    expect(members("PushPayload", read(APP))).toBe(sent);
  });

  it("tells apart two formats that differ only after a first line ending in a semicolon", () => {
    const format = (lastField: string) =>
      [
        "export type Format =",
        '  | { kind: "event_reminder"; groupId: string; eventId: string;',
        "    }",
        `  | { kind: "announcement"; groupId: string; ${lastField}: string };`,
        "",
        "const next = 1;",
        "",
      ].join("\n");
    const one = members("Format", format("announcementId"));
    const other = members("Format", format("postId"));
    expect(one).toContain("announcementId");
    expect(other).toContain("postId");
    expect(one).not.toBe(other);
  });

  it("runs the app's checks when the sender changes", () => {
    expect(unwatched([SENDER])).toEqual([]);
  });
});
