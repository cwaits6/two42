import type { RotationStatus } from "@/shared/supperLabels";
import type { Draft } from "@/shared/supperShuffle";

import type { WriteResult } from "./backend";
import type {
  HostingDetails,
  RotationAdded,
  RotationColumns,
  RotationFormRead,
  SupperEmailed,
  SupperRotationRead,
  SupperTablesRead,
} from "./supperLeaderTypes";
import type { GroupMembership, Viewer } from "./types";

/**
 * Running a Supper club rotation, for whoever manages the group's Supper club.
 * Each is made as the signed-in member, so row security decides; the writes
 * that email the tables go through the web app, which sends the emails.
 */
export type SupperLeaderBackend = {
  supperRotation(viewer: Viewer, group: GroupMembership, rotationId: string): Promise<SupperRotationRead>;
  supperTables(viewer: Viewer, group: GroupMembership, rotationId: string): Promise<SupperTablesRead>;
  /** `rotationId` to edit one, `fromId` for Start next rotation, neither for a new one. */
  supperRotationForm(
    viewer: Viewer,
    group: GroupMembership,
    ids: { rotationId?: string; fromId?: string },
  ): Promise<RotationFormRead>;
  /** Adds the rotation, then its proposed dates. */
  supperRotationAdd(
    viewer: Viewer,
    groupId: string,
    row: RotationColumns,
    previousRotationId: string | null,
    starts: string[],
  ): Promise<RotationAdded>;
  supperRotationSave(viewer: Viewer, rotationId: string, row: Partial<RotationColumns>): Promise<WriteResult>;
  supperRotationOpen(viewer: Viewer, rotationId: string): Promise<WriteResult>;
  supperRotationEnd(viewer: Viewer, rotationId: string): Promise<WriteResult>;
  /** Deletes the rotation through the web app, which tells the people; refused once it is past `status`, the stage the leader confirmed. */
  supperRotationDelete(rotationId: string, status: RotationStatus): Promise<SupperEmailed>;
  supperDateAdd(viewer: Viewer, rotationId: string, groupId: string, startsAt: string): Promise<WriteResult>;
  /** Replaces the rotation's dates with the ones its schedule proposes. */
  supperDatesPropose(rotationId: string, starts: string[]): Promise<WriteResult>;
  /** Moves a date through the web app, which moves its suppers and emails their tables. */
  supperDateMove(dateId: string, startsAt: string): Promise<SupperEmailed>;
  /** Deletes a date through the web app, which deletes its suppers and emails their tables. */
  supperDateDelete(dateId: string): Promise<SupperEmailed>;
  supperDraftSave(viewer: Viewer, rotationId: string, groupId: string, draft: Draft): Promise<WriteResult>;
  /**
   * Publishes the saved draft through the web app, which emails each person
   * whose table changed; refused with `reload` when the saved draft is no longer `draft`.
   */
  supperPublish(rotationId: string, draft: Draft): Promise<SupperEmailed>;
  supperHostingDetails(viewer: Viewer, details: HostingDetails): Promise<WriteResult>;
  supperPartyAdd(rotationId: string, profileIds: string[]): Promise<WriteResult>;
  /** Deletes the party while sign-ups are open; once tables are published it withdraws, which keeps its seats at suppers held. */
  supperPartyRemove(viewer: Viewer, partyId: string, published: boolean): Promise<WriteResult>;
};
