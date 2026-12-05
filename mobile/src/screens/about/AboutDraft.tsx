import { createContext, useContext, useState, type ReactNode } from "react";

import { ENTRY_REMOVED, NOT_A_MEMBER, type AboutPerson, type GroupAbout } from "@/data/about";
import type { WriteResult } from "@/data/backend";
import { useGroup } from "@/member/GroupContext";
import { backend } from "@/services";
import { aboutChanges, hasChanges, type LeaderEntry } from "@/shared/aboutChanges";
import { failureMessage } from "@/shared/errorCopy";

import { editableSummary, summaryBlocks, type EditableSummary } from "./aboutSummary";
import { rebaseLeaders } from "./rebaseLeaders";

export type AboutDraft = {
  /** The Leadership list as it will be saved, in page order. */
  leaders: LeaderEntry[];
  person: (profileId: string) => AboutPerson | null;
  /** How the stored summary can be edited here, and the text being edited when it can. */
  summary: EditableSummary;
  /** The summary as stored, shown read-only when it can't be edited here. */
  storedSummary: string | null;
  summaryText: string;
  setSummaryText: (text: string) => void;
  dirty: boolean;
  /** A leader's title or bio typed and not yet kept with Done, which a swipe down would also lose. */
  leaderTyping: boolean;
  setLeaderTyping: (typing: boolean) => void;
  saving: boolean;
  addLeader: (person: AboutPerson) => void;
  moveLeader: (profileId: string, direction: -1 | 1) => void;
  editLeader: (profileId: string, title: string, bio: string) => void;
  removeLeader: (profileId: string) => void;
  save: () => Promise<WriteResult>;
};

/** Both are refused before anything is written, so nothing stored has changed. */
const refusedUnwritten = (result: WriteResult) => !result.ok && (result.message === ENTRY_REMOVED || result.message === NOT_A_MEMBER);

const entries = (about: GroupAbout): LeaderEntry[] => about.leaders.map(({ profile_id, title, bio }) => ({ profile_id, title, bio }));

const DraftContext = createContext<AboutDraft | null>(null);

export function useAboutDraft(): AboutDraft {
  const draft = useContext(DraftContext);
  if (!draft) throw new Error("useAboutDraft outside Edit About");
  return draft;
}

/** One edit of the About page, shared by Edit About's screens. Nothing is stored until Save. */
export function AboutDraftProvider({ about, children }: { about: GroupAbout; children: ReactNode }) {
  const { viewer, group } = useGroup();
  const [saved, setSaved] = useState<LeaderEntry[]>(() => entries(about));
  const [leaders, setLeaders] = useState(saved);
  const [people, setPeople] = useState<Record<string, AboutPerson | null>>(() =>
    Object.fromEntries(about.leaders.map((leader) => [leader.profile_id, leader.person])),
  );
  const [summary] = useState(() => editableSummary(about.summary));
  const savedText = summary.editable ? summary.text : "";
  const [summaryText, setSummaryText] = useState(savedText);
  const [saving, setSaving] = useState(false);
  const [leaderTyping, setLeaderTyping] = useState(false);
  // Set when a Save failed part way and what it stored could not be read back: the next Save reads it
  // first, and does not write against a baseline that may be wrong.
  const [unread, setUnread] = useState<{ removed: string[] } | null>(null);
  // A failed Save may still have stored its summary, so the next Save sends the summary even if it
  // now matches the one this edit opened with.
  const [summaryMaybeStored, setSummaryMaybeStored] = useState(false);

  // An untouched summary is left out, so a Save never rewrites the stored blocks with the app's plain ones.
  const summaryEdited = summary.editable && (summaryMaybeStored || summaryText.trimEnd() !== savedText);
  const changes = aboutChanges(saved, leaders, summaryEdited ? summaryBlocks(summaryText) : null);

  const draft: AboutDraft = {
    leaders,
    person: (profileId) => people[profileId] ?? null,
    summary,
    storedSummary: about.summary,
    summaryText,
    setSummaryText,
    dirty: hasChanges(changes),
    leaderTyping,
    setLeaderTyping,
    saving,
    addLeader(person) {
      if (leaders.some((l) => l.profile_id === person.id)) return;
      // Someone removed earlier in this edit returns with what is saved for them.
      const entry = saved.find((l) => l.profile_id === person.id) ?? { profile_id: person.id, title: "", bio: "" };
      setPeople((prev) => ({ ...prev, [person.id]: prev[person.id] ?? person }));
      setLeaders([...leaders, entry]);
    },
    moveLeader(profileId, direction) {
      const index = leaders.findIndex((l) => l.profile_id === profileId);
      const target = index + direction;
      if (index < 0 || target < 0 || target >= leaders.length) return;
      const next = [...leaders];
      [next[index], next[target]] = [next[target], next[index]];
      setLeaders(next);
    },
    editLeader(profileId, title, bio) {
      setLeaders(leaders.map((l) => (l.profile_id === profileId ? { ...l, title, bio } : l)));
    },
    removeLeader(profileId) {
      setLeaders(leaders.filter((l) => l.profile_id !== profileId));
    },
    async save() {
      setSaving(true);
      let base = saved;
      let draftLeaders = leaders;
      // Part of a failed Save may have landed, so the next one is worked out against what is stored now.
      const recover = async (removed: string[]) => {
        let stored: GroupAbout;
        try {
          stored = await backend.groupAbout(viewer, group.groupId);
        } catch {
          setUnread({ removed });
          return false;
        }
        ({ saved: base, leaders: draftLeaders } = rebaseLeaders(base, draftLeaders, entries(stored), removed));
        setSaved(base);
        setLeaders(draftLeaders);
        setPeople((prev) => ({ ...Object.fromEntries(stored.leaders.map((l) => [l.profile_id, l.person])), ...prev }));
        setUnread(null);
        return true;
      };
      if (unread && !(await recover(unread.removed))) {
        setSaving(false);
        return { ok: false, message: failureMessage("save the About page", "network") };
      }
      const sending = aboutChanges(base, draftLeaders, summaryEdited ? summaryBlocks(summaryText) : null);
      const result = await backend.saveAbout(viewer, group.groupId, sending);
      if (!result.ok && sending.summary !== undefined) setSummaryMaybeStored(true);
      if (!result.ok && sending.leaders && !refusedUnwritten(result)) await recover(sending.leaders.removed);
      setSaving(false);
      return result;
    },
  };

  return <DraftContext.Provider value={draft}>{children}</DraftContext.Provider>;
}
