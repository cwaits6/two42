import { API_URL } from "@/config";
import type { InviteLink } from "@/data/peopleBackend";
import { displayName } from "@/shared/names";
import { expiryLabel, inviteStatus, inviteUrl, usesLabel, type GroupInviteStatus } from "@/shared/invites";

/** The address a link opens, on the web app's one canonical host, as the web builds it. */
export function linkFor(invite: Pick<InviteLink, "token">): string {
  return inviteUrl(API_URL, invite.token);
}

/** "Never expires · Used 2 times · Created by Zoe Dummyfield", as the web words a link's card. */
export function inviteMeta(invite: InviteLink, timeZone: string): string {
  return [
    expiryLabel(invite.expires_at, timeZone),
    usesLabel(invite.uses, invite.max_uses),
    `Created by ${invite.creator ? displayName(invite.creator) : "a leader"}`,
  ].join(" · ");
}

/** Active links and past ones, each with its status, keeping the read's newest-first order. */
export function splitInvites(invites: InviteLink[], now: Date) {
  const withStatus = invites.map((invite) => ({ invite, status: inviteStatus(invite, invite.uses, now) as GroupInviteStatus }));
  return {
    active: withStatus.filter((i) => i.status === "active").map((i) => i.invite),
    past: withStatus.filter((i) => i.status !== "active"),
  };
}
