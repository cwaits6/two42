"use client";

import { useState } from "react";
import { HandHeart, UserRound } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { Me } from "@/components/prayer/PrayerBoard";
import { SwitchRow } from "@/components/prayer/SwitchRow";
import { Segmented } from "@/components/ui/segmented";
import { REQUEST_TEXT_MAX, type NewPrayerRequest, type PrayerAudience } from "@/lib/prayer/requests";

export type PrayerTeamChoice = { name: string } | null | "unavailable";

export function PrayerComposer({
  me,
  groupName,
  prayerTeam,
  onPost,
}: {
  me: Me;
  groupName: string;
  /**
   * The group's prayer team; null when it is off, and only the whole group is
   * offered. "unavailable" when it couldn't be read: posting is held back, so a
   * request meant for the team never goes to the whole group.
   */
  prayerTeam: PrayerTeamChoice;
  onPost: (draft: NewPrayerRequest) => Promise<boolean>;
}) {
  const [body, setBody] = useState("");
  const [anonymous, setAnonymous] = useState(false);
  const [shareWith, setShareWith] = useState<PrayerAudience>("group");
  const [submitting, setSubmitting] = useState(false);

  const unavailable = prayerTeam === "unavailable";
  const team = unavailable ? null : prayerTeam;
  const toTeam = team !== null && shareWith === "prayer_team";
  const canPost = body.trim().length > 0 && !submitting && !unavailable;

  const submit = async () => {
    if (!canPost) return;
    setSubmitting(true);
    let ok = false;
    try {
      ok = await onPost({
        body: body.trim(),
        is_anonymous: anonymous && !toTeam,
        ...(team ? { share_with: shareWith } : {}),
      });
    } finally {
      setSubmitting(false);
    }
    if (ok) {
      setBody("");
      setAnonymous(false);
      setShareWith("group");
    }
  };

  return (
    <div className="overflow-hidden rounded-2xl border border-border bg-card">
      <div className="p-5 pb-0">
        <div className="mb-3.5 flex items-center gap-2.5">
          <Avatar
            size="lg"
            className={`shrink-0 transition-opacity ${anonymous && !toTeam ? "opacity-25" : ""}`}
          >
            {me.avatarUrl && <AvatarImage src={me.avatarUrl} alt="" />}
            <AvatarFallback className="bg-brand-bg-light font-bold text-foreground">
              {me.initials}
            </AvatarFallback>
          </Avatar>
          <h2 id="prayer-composer-title" className="text-xl font-semibold text-foreground">
            Share a request
          </h2>
        </div>

        <Textarea
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder="What can we pray with you about?"
          rows={4}
          maxLength={REQUEST_TEXT_MAX}
          aria-labelledby="prayer-composer-title"
          className="bg-background text-base"
        />
      </div>

      <div className="flex flex-col gap-4 p-5">
        {unavailable && (
          <p role="alert" className="text-base text-destructive">
            Couldn&apos;t load who you can share with. Reload the page to post a request.
          </p>
        )}
        {team && (
          <div className="flex flex-col gap-2">
            <span id="prayer-share-with" className="text-base font-semibold text-foreground">
              Share with
            </span>
            <Segmented
              label="Share with"
              options={[
                { value: "group" as const, label: "Whole group" },
                { value: "prayer_team" as const, label: team.name },
              ]}
              value={shareWith}
              onChange={setShareWith}
            />
          </div>
        )}
        <SwitchRow
          id="prayer-anonymous"
          on={anonymous && !toTeam}
          onToggle={setAnonymous}
          title="Share anonymously"
          sub={toTeam ? "Prayer team requests always show your name." : "Your name is hidden — only the request is shown."}
          icon={<UserRound className="h-4 w-4" aria-hidden="true" />}
          disabled={toTeam}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-background px-5 py-3.5">
        <p className="text-base text-muted-foreground">
          Posting to{" "}
          <strong className="font-semibold text-foreground">{toTeam ? team.name : groupName}</strong>{" "}
          as{" "}
          <strong className="font-semibold text-foreground">
            {anonymous && !toTeam ? "Anonymous" : me.name}
          </strong>
        </p>
        <Button type="button" onClick={submit} disabled={!canPost} className="font-semibold">
          <HandHeart aria-hidden="true" />
          {submitting ? "Posting…" : "Post request"}
        </Button>
      </div>
    </div>
  );
}
