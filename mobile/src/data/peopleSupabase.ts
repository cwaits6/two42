import type { SupabaseClient } from "@supabase/supabase-js";

import type { PeopleBackend } from "./peopleBackend";
import { readGroupDates, readGroupLabels, readGroupToDo, readInviteLinks, readJoinRequests, readMemberAdmin, readOwnMemberSince } from "./peopleReads";
import {
  addGroupMember,
  addInviteLink,
  addLabel,
  addMemberWithoutAccount,
  inviteMemberWithoutAccount,
  deleteLabel,
  labelMembers,
  removeGroupMember,
  reviewJoinRequest,
  reviewNewPersonRequest,
  revokeInviteLink,
  saveLabel,
  saveMemberSince,
  saveMemberWithoutAccount,
  setInviteAskFirst,
  setMemberLabels,
  setMemberRole,
} from "./peopleWrites";

export function createSupabasePeople(client: SupabaseClient): PeopleBackend {
  return {
    groupToDo: (viewer, group) => readGroupToDo(client, viewer, group),
    joinRequests: (viewer, groupId) => readJoinRequests(client, viewer, groupId),
    reviewJoinRequest: (requestId, approve) => reviewJoinRequest(client, requestId, approve),
    inviteLinks: (viewer, groupId) => readInviteLinks(client, viewer, groupId),
    reviewNewPersonRequest: (groupId, requestId, approve) => reviewNewPersonRequest(client, groupId, requestId, approve),
    addInviteLink: (viewer, groupId, expiry, uses, askFirst) => addInviteLink(client, viewer, groupId, expiry, uses, askFirst),
    setInviteAskFirst: (groupId, inviteId, askFirst) => setInviteAskFirst(client, groupId, inviteId, askFirst),
    revokeInviteLink: (inviteId) => revokeInviteLink(client, inviteId),
    groupLabels: (viewer, groupId) => readGroupLabels(client, viewer, groupId),
    addLabel: (_viewer, groupId, name, color) => addLabel(client, groupId, name, color),
    saveLabel: (viewer, groupId, labelId, name, color) => saveLabel(client, viewer, groupId, labelId, name, color),
    deleteLabel: (viewer, groupId, labelId) => deleteLabel(client, viewer, groupId, labelId),
    memberAdmin: (viewer, groupId) => readMemberAdmin(client, viewer, groupId),
    addGroupMember: (viewer, groupId, profileId) => addGroupMember(client, viewer, groupId, profileId),
    addMemberWithoutAccount: (groupId, draft) => addMemberWithoutAccount(client, groupId, draft),
    inviteMemberWithoutAccount: (groupId, profileId, email) => inviteMemberWithoutAccount(client, groupId, profileId, email),
    saveMemberWithoutAccount: (groupId, profileId, draft, nameOnly) =>
      saveMemberWithoutAccount(client, groupId, profileId, draft, nameOnly),
    setMemberRole: (viewer, groupId, membershipId, role) => setMemberRole(client, viewer, groupId, membershipId, role),
    setMemberLabels: (viewer, groupId, membershipId, add, remove) => setMemberLabels(client, viewer, groupId, membershipId, add, remove),
    labelMembers: (viewer, groupId, membershipIds, labelId, on) => labelMembers(client, viewer, groupId, membershipIds, labelId, on),
    removeGroupMember: (viewer, groupId, membershipId) => removeGroupMember(client, viewer, groupId, membershipId),
    groupDates: (_viewer, groupId) => readGroupDates(client, groupId),
    ownMemberSince: () => readOwnMemberSince(client),
    saveMemberSince: (_viewer, groupId, profileId, date) => saveMemberSince(client, groupId, profileId, date),
  };
}
