/**
 * Links opened before the app could act on them. Held in memory only: a link
 * opened and then left for a later launch of the app is not opened again.
 */
let member: string | null = null;
let web: string | null = null;
let memberReady = false;

export const pendingLinks = {
  /** A member screen opened while signed out, opened once the member is signed in. */
  holdMember(path: string) {
    member = path;
  },
  /** Whether a member screen can open now: signed in with first-time setup done. */
  setMemberReady(ready: boolean) {
    memberReady = ready;
  },
  memberReady(): boolean {
    return memberReady;
  },
  takeMember(): string | null {
    const path = member;
    member = null;
    return path;
  },
  /** A web page opened as the app launched, before the in-app browser can show. */
  holdWeb(path: string) {
    web = path;
  },
  takeWeb(): string | null {
    const path = web;
    web = null;
    return path;
  },
};
