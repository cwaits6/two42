// The words of a Supper club push. Pure, so the reminder job and the web app
// build the same text. A locked phone shows a push, so none of them carries an
// address, who is coming or what a person brings: the Supper club page has those.

import type { PushNotice } from "./expo-push.ts";

export interface SupperPushText {
  title: string;
  body: string;
}

const hostedBy = (date: string, host: string | null | undefined) => (host ? `${date}, hosted by ${host}` : date);

/** `next` is the person's first supper that has not started; null when they have none still to come. */
export function yourTablePush(rotationTitle: string, next: { date: string; host?: string | null } | null): SupperPushText {
  return {
    title: `${rotationTitle}: your table`,
    body: next ? `Your next supper is ${hostedBy(next.date, next.host)}.` : "Your table changed.",
  };
}

export function supperMovedPush(newDate: string, oldDate: string): SupperPushText {
  return {
    title: "Your supper moved",
    body: `Now ${newDate} (was ${oldDate}). Please say again whether you're going.`,
  };
}

export function supperOffPush(rotationTitle: string, date: string): SupperPushText {
  return { title: "Your supper is off", body: `${rotationTitle}: your supper on ${date} is off.` };
}

/** Why a person hears that a rotation was deleted: they signed up, have a supper still to come, or wait for a table. */
export type RotationOffNotice = "signed_up" | "supper" | "waiting";

export function rotationOffPush(rotationTitle: string, notice: RotationOffNotice): SupperPushText {
  const off = `${rotationTitle} won't go ahead, so`;
  switch (notice) {
    case "signed_up":
      return { title: "Supper club is off", body: `${off} your sign-up is gone.` };
    case "supper":
      return { title: "Your suppers are off", body: `${off} your suppers still to come are off.` };
    case "waiting":
      return { title: "Supper club is off", body: `${off} you're no longer waiting for a table.` };
  }
}

export function supperReminderPush(date: string, host: string | null | undefined): SupperPushText {
  return { title: "Supper tomorrow", body: `${hostedBy(date, host)}.` };
}

/** A push that opens the group's Supper club page. */
export function supperPushNotice(profileId: string, groupId: string, text: SupperPushText): PushNotice {
  return { profileId, ...text, data: { kind: "supper_club", groupId } };
}
