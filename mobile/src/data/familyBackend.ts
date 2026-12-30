import type { FamilyCandidate, FamilyRow, FamilySide, VisibleFamilyLink } from "@/shared/familyLinks";

/** `code` is the database's reason for a refusal; `gone` is a request there was nothing left of to answer. */
export type FamilyWrite = { ok: true } | { ok: false; code?: string; gone?: true };

/** Parents and children in other households. Every read throws ReadError, and the server decides who sees what. */
export type FamilyBackend = {
  /** Every family link the member may see on entries. */
  visibleFamilyLinks(): Promise<VisibleFamilyLink[]>;
  /** The member's own family links, and the requests they sent and got. */
  myFamily(): Promise<FamilyRow[]>;
  searchFamily(query: string): Promise<FamilyCandidate[]>;
  /** People outside the member's household with their last name. */
  suggestFamily(): Promise<FamilyCandidate[]>;
  askFamily(personId: string, askedIs: FamilySide): Promise<FamilyWrite>;
  acceptFamily(requestId: string): Promise<FamilyWrite>;
  declineFamily(requestId: string): Promise<FamilyWrite>;
  cancelFamily(requestId: string): Promise<FamilyWrite>;
  removeFamily(linkId: string): Promise<FamilyWrite>;
  /** The same list for a church admin in Edit member. */
  memberFamily(memberId: string): Promise<FamilyRow[]>;
  /** For a member without an account only, as adding is. */
  searchMemberFamily(memberId: string, query: string): Promise<FamilyCandidate[]>;
  addMemberFamily(memberId: string, personId: string, askedIs: FamilySide): Promise<FamilyWrite>;
};
