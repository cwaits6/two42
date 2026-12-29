import type { ReplyStatus } from "@/shared/supperLabels";

import type { WriteResult } from "./backend";
import type {
  BringListSave,
  NextSupper,
  SupperClubRead,
  SupperFeedLink,
  SupperMoved,
  SupperSignUpInput,
  SupperSignUpResult,
} from "./supperTypes";
import type { GroupMembership, Viewer } from "./types";

/** The Supper club's reads and writes, each made as the signed-in member. */
export type SupperBackend = {
  /** Whether the group has the Supper club on, which shows its row; throws ReadError when that couldn't be read. */
  supperClubEnabled(viewer: Viewer, groupId: string): Promise<boolean>;
  supperClub(viewer: Viewer, group: GroupMembership): Promise<SupperClubRead>;
  /** Signs up, or saves a sign-up's details, in the web's order: the party, its answers, address, food needs, dates. */
  supperSignUp(viewer: Viewer, input: SupperSignUpInput): Promise<SupperSignUpResult>;
  /** Removes a sign-up while sign-ups are open. */
  supperRemoveSignUp(viewer: Viewer, partyId: string): Promise<WriteResult>;
  /** Withdraws a party once sign-ups have closed; `label` is the button's, for the refusal. */
  supperWithdraw(viewer: Viewer, partyId: string, label: string): Promise<WriteResult>;
  supperJoinWaitlist(viewer: Viewer, rotationId: string, partnerId: string | null): Promise<WriteResult>;
  supperReply(viewer: Viewer, supperId: string, profileId: string, status: ReplyStatus): Promise<WriteResult>;
  supperSaveBringList(viewer: Viewer, save: BringListSave): Promise<WriteResult>;
  supperHostUnavailable(viewer: Viewer, supperId: string, value: boolean): Promise<WriteResult>;
  supperLength(viewer: Viewer, supperId: string, minutes: number): Promise<WriteResult>;
  /** Moves a supper through the web app, which emails the table. */
  supperMove(supperId: string, startsAt: string): Promise<SupperMoved>;
  /** Makes the member's calendar link, ending any earlier one. */
  supperFeedLink(): Promise<SupperFeedLink>;
  /** The viewer's next supper in the group, for Home; null when there is none. */
  nextSupper(viewer: Viewer, groupId: string): Promise<NextSupper | null>;
};
