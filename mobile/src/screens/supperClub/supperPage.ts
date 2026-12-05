import { peopleOf } from "@/data/supperReads";
import type { RotationData, SupperClubRead, SupperRow } from "@/data/supperTypes";
import type { Viewer } from "@/data/types";
import { bringListFor } from "@/shared/bringList";
import {
  FORMAT_HELP,
  FORMAT_LABELS,
  isReplyStatus,
  STATUS_LABELS,
  supperLengthLabel,
  supperOpen,
  supperWhen,
  type ReplyStatus,
} from "@/shared/supperLabels";
import { formatAddress, partyName } from "@/shared/supperParty";
import { dayKey, formatEventDate } from "@/shared/zone";

/** A name the viewer can't read, such as someone who has left the group. */
const UNNAMED = "A member";

export type WithdrawCopy = { label: string; title: string; description: string; done: string };

export const WITHDRAW: WithdrawCopy = {
  label: "Withdraw from this rotation",
  title: "Withdraw from this rotation?",
  description: "Your seats at suppers still to come are freed. Suppers that have happened keep you.",
  done: "You've withdrawn from this rotation.",
};

export const LEAVE_WAITLIST: WithdrawCopy = {
  label: "Leave the waiting list",
  title: "Leave the waiting list?",
  description: "You come off the waiting list for this rotation.",
  done: "You've left the waiting list.",
};

export type BringGuest = { partyId: string; names: string; item: string | null };

export type BringListView = {
  supper: { id: string; rotationId: string; groupId: string; tableId: string; label: string };
  guests: BringGuest[];
  /** Each guest party's items at earlier suppers this rotation, oldest first, for Suggest. */
  earlier: Record<string, string[]>;
  supperIndex: number;
};

export type SupperCardView = {
  supperId: string;
  heading: string;
  startsAt: string;
  lengthMinutes: number;
  when: string;
  length: string;
  host: string;
  address: string | null;
  atTable: { id: string; name: string }[];
  /** What the viewer's party brings, when the rotation's hosts say. */
  bringing: string | null;
  replies: Record<string, ReplyStatus>;
  /** The viewer and their partner, who each answer for themselves or each other. */
  mine: { id: string; label: string }[];
  /** The supper has not started and the rotation is running. */
  open: boolean;
  isHost: boolean;
  canMove: boolean;
  hostUnavailable: boolean;
  /** For the host: the food needs of the parties with someone going. */
  foodNotes: { names: string; notes: string }[];
  /** For the host while the rotation's hosts say what guests bring. */
  bringList: BringListView | null;
  calendarTitle: string;
};

export type PageHeader = { rotationId: string; title: string; subtitle: string };

export type SupperPage =
  | { kind: "none" }
  | { kind: "draft"; header: PageHeader }
  | {
      kind: "open";
      header: PageHeader;
      help: string;
      /** "Sign up by …", while sign-ups are open. */
      signUpBy: string | null;
      dates: string[];
      windowOpen: boolean;
      signedUp: boolean;
      /** After the window: what the closed card says, and Withdraw for a party still in. */
      closedLine: string | null;
      withdraw: { partyId: string; copy: WithdrawCopy } | null;
    }
  | { kind: "waitlistOffer"; header: PageHeader }
  | { kind: "standing"; header: PageHeader; line: string; withdraw: { partyId: string; copy: WithdrawCopy } | null }
  | {
      kind: "table";
      header: PageHeader;
      upcoming: SupperCardView[];
      past: string[];
      hasFeedLink: boolean;
      withdraw: { partyId: string; copy: WithdrawCopy } | null;
    };

/** How many of the table are going, not going and yet to reply, for the host. */
export function replyCounts(card: Pick<SupperCardView, "atTable">, replies: Record<string, ReplyStatus>) {
  const going = card.atTable.filter((p) => replies[p.id] === "going");
  const notGoing = card.atTable.filter((p) => replies[p.id] === "not_going");
  return {
    going: `${going.length} going${going.length > 0 ? `: ${going.map((p) => p.name).join(", ")}` : ""}`,
    rest: `${notGoing.length} not going · ${card.atTable.length - going.length - notGoing.length} no reply yet`,
  };
}

/** What the Supper club page shows this viewer, by the web page's rules. */
export function supperPage(
  read: SupperClubRead,
  viewer: Pick<Viewer, "userId" | "timeZone">,
  groupId: string,
  now: Date,
): SupperPage {
  const { rotation, data } = read;
  if (!rotation) return { kind: "none" };
  const zone = viewer.timeZone;
  const { status, format } = rotation;
  const today = dayKey(now.toISOString(), zone);
  // Sign-ups stay open through the close date, as the sign-up form does.
  const statusLabel = status === "open" && today > rotation.signup_closes_on ? "Sign-ups closed" : STATUS_LABELS[status];
  const header: PageHeader = {
    rotationId: rotation.id,
    title: rotation.title,
    subtitle: `${statusLabel} · ${FORMAT_LABELS[format]}`,
  };
  if (status === "draft" || !data) return { kind: "draft", header };

  const me = viewer.userId;
  const myPartyId = data.members.find((m) => m.profile_id === me)?.party_id ?? null;
  const myParty = data.parties.find((p) => p.id === myPartyId) ?? null;
  const partnerId = myPartyId ? (peopleOf(data, myPartyId).find((id) => id !== me) ?? null) : null;

  if (status === "open") {
    const windowOpen = today <= rotation.signup_closes_on;
    return {
      kind: "open",
      header,
      help: FORMAT_HELP[format],
      signUpBy: windowOpen ? `Sign up by ${formatEventDate(`${rotation.signup_closes_on}T12:00:00Z`, "UTC")}.` : null,
      dates: data.dates.map((d) => supperWhen(d.starts_at, zone)),
      windowOpen,
      signedUp: Boolean(myParty),
      closedLine: windowOpen ? null : `Sign-ups are closed. ${myParty ? "You're signed up; " : ""}Tables come next.`,
      withdraw: !windowOpen && myParty && myParty.status !== "withdrawn" ? { partyId: myParty.id, copy: WITHDRAW } : null,
    };
  }

  // Published or ended: only the viewer's own tables are readable.
  const myTables = new Set(data.seats.filter((s) => s.party_id === myPartyId && !s.left_at).map((s) => s.table_id));
  const suppers = data.suppers.filter((d) => myTables.has(d.table_id));

  if (!myParty && status === "published") return { kind: "waitlistOffer", header };

  if (!myParty || myParty.status !== "signed_up" || suppers.length === 0) {
    return {
      kind: "standing",
      header,
      line:
        myParty?.status === "waitlisted"
          ? "You're on the waiting list. The leader will find you a table."
          : myParty?.status === "withdrawn"
            ? "You've withdrawn from this rotation."
            : "You're not at a table for this rotation.",
      withdraw:
        myParty && myParty.status !== "withdrawn" && status === "published"
          ? { partyId: myParty.id, copy: myParty.status === "waitlisted" ? LEAVE_WAITLIST : WITHDRAW }
          : null,
    };
  }

  const nameOf = new Map(read.tablePeople.map((p) => [p.id, p.name]));
  const firstNameOf = new Map(read.tablePeople.map((p) => [p.id, p.firstName]));
  const firstNames = (partyId: string) =>
    partyName(peopleOf(data, partyId).map((id) => firstNameOf.get(id) ?? UNNAMED));
  const time = now.getTime();
  const upcoming = suppers.filter((d) => new Date(d.starts_at).getTime() > time);
  const past = suppers.filter((d) => new Date(d.starts_at).getTime() <= time);

  const card = (d: SupperRow, heading: string): SupperCardView => {
    const seated = data.seats.filter((s) => s.table_id === d.table_id && !s.left_at).map((s) => s.party_id);
    const isHost = d.host_party_id === myPartyId;
    const address = data.addresses.find((a) => a.party_id === d.host_party_id);
    const replies = Object.fromEntries(
      data.replies
        .filter((r) => r.supper_id === d.id)
        .flatMap((r) => (isReplyStatus(r.status) ? [[r.profile_id, r.status] as const] : [])),
    );
    const open = supperOpen(status, d.starts_at, now);
    const when = supperWhen(d.starts_at, zone);
    return {
      supperId: d.id,
      heading,
      startsAt: d.starts_at,
      lengthMinutes: d.length_minutes,
      when,
      length: supperLengthLabel(d.length_minutes),
      host: isHost ? "You" : d.host_party_id ? firstNames(d.host_party_id) : "Not chosen yet",
      address: address ? formatAddress(address) : null,
      atTable: seated.flatMap((partyId) => peopleOf(data, partyId)).map((id) => ({ id, name: nameOf.get(id) ?? UNNAMED })),
      bringing:
        rotation.bring_list_enabled && !isHost
          ? (data.contributions.find((c) => c.supper_id === d.id && c.party_id === myPartyId)?.item ?? null)
          : null,
      replies,
      mine: [me, ...(partnerId ? [partnerId] : [])].map((id, index) => ({
        id,
        label: index === 0 ? "Your reply" : `${firstNameOf.get(id) ?? UNNAMED}'s reply`,
      })),
      open,
      isHost,
      canMove: open && (isHost || read.canManage),
      hostUnavailable: d.host_unavailable,
      foodNotes: isHost ? foodNotes(data, seated, replies, firstNames) : [],
      bringList:
        isHost && open && rotation.bring_list_enabled
          ? {
              supper: { id: d.id, rotationId: rotation.id, groupId, tableId: d.table_id, label: when },
              ...bringListFor(d, data, firstNames),
            }
          : null,
      calendarTitle: `${rotation.title}: supper`,
    };
  };

  return {
    kind: "table",
    header,
    upcoming: upcoming.map((d, index) => card(d, index === 0 ? "Your next supper" : "Later")),
    past: past.map((d) => supperWhen(d.starts_at, zone)),
    hasFeedLink: read.hasFeedLink,
    withdraw: status === "published" ? { partyId: myParty.id, copy: WITHDRAW } : null,
  };
}

function foodNotes(
  data: RotationData,
  seated: string[],
  replies: Record<string, ReplyStatus>,
  firstNames: (partyId: string) => string,
): { names: string; notes: string }[] {
  return seated
    .filter((partyId) => peopleOf(data, partyId).some((id) => replies[id] === "going"))
    .flatMap((partyId) => {
      const note = data.notes.find((n) => n.party_id === partyId);
      return note ? [{ names: firstNames(partyId), notes: note.food_notes }] : [];
    });
}

/** One supper's card on the page, to open its bring list, move or length screen. */
export function findCard(page: SupperPage, supperId: string): SupperCardView | null {
  return page.kind === "table" ? (page.upcoming.find((card) => card.supperId === supperId) ?? null) : null;
}
