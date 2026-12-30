"use client";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { PhotoButton } from "@/components/ui/photo-viewer";
import { ProfileForm, type OwnMemberSince } from "@/components/profile/ProfileForm";
import { FamilyCard } from "@/components/family/FamilyCard";
import { DirectoryPreview } from "@/components/profile/DirectoryPreview";
import { displayName, initials } from "@/lib/names";
import { formatPhone } from "@/lib/sanitize";
import type { FamilyUnit, Profile } from "@/lib/types";
import type { ProfileRecords } from "@/lib/integrations/records/labels";

interface MyProfileViewProps {
  profile: Profile;
  family: FamilyUnit | null;
  records?: ProfileRecords | null;
  memberSince?: OwnMemberSince;
}

const eyebrow =
  "text-base font-bold uppercase tracking-wider text-muted-foreground";

export function MyProfileView({ profile, family, records = null, memberSince }: MyProfileViewProps) {
  const city = profile.city
    ? `${profile.city}${profile.state ? `, ${profile.state}` : ""}`
    : family?.city
      ? `${family.city}${family.state ? `, ${family.state}` : ""}`
      : null;
  const summary = [profile.phone_mobile && formatPhone(profile.phone_mobile), city]
    .filter(Boolean)
    .join(" · ");

  const avatar = (
    <Avatar className="h-13 w-13 shrink-0">
      {profile.avatar_url && <AvatarImage src={profile.avatar_url} alt={displayName(profile)} />}
      <AvatarFallback className="bg-brand-primary text-white text-lg">{initials(profile)}</AvatarFallback>
    </Avatar>
  );

  return (
    <div className="space-y-6">
      {/* How others see you */}
      <div className="rounded-xl border border-brand-primary/25 bg-brand-warm p-5 sm:px-6">
        <p className={`${eyebrow} mb-3`}>How others see you</p>
        <div className="flex items-center gap-4">
          {profile.avatar_url ? (
            <PhotoButton src={profile.avatar_url} name={displayName(profile)} className="shrink-0 rounded-full">
              {avatar}
            </PhotoButton>
          ) : (
            avatar
          )}
          <div className="min-w-0">
            <p className="font-bold">{displayName(profile)}</p>
            <p className="text-base text-muted-foreground">
              {profile.is_unlisted
                ? "Your details are hidden from the directory. People in your groups see only your name and photo."
                : summary || "No contact info shared yet."}
            </p>
          </div>
        </div>
        <div className="mt-4">
          <DirectoryPreview />
        </div>
      </div>

      {/* Household photo */}
      {family?.photo_url && (
        <PhotoButton
          src={family.photo_url}
          name={`${family.family_name} household`}
          className="block w-full rounded-xl"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={family.photo_url}
            alt="Household photo"
            className="h-56 w-full rounded-xl object-cover sm:h-64"
          />
        </PhotoButton>
      )}

      <FamilyCard hidden={profile.is_unlisted} />

      {/* Personal details editor */}
      <ProfileForm
        profile={profile}
        families={[]}
        family={family}
        isAdmin={false}
        records={records}
        memberSince={memberSince}
      />
    </div>
  );
}
