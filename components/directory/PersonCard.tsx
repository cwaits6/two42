"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PhotoButton } from "@/components/ui/photo-viewer";
import { buttonVariants } from "@/components/ui/button-variants";
import {
  Briefcase,
  Cake,
  CalendarDays,
  Download,
  Globe,
  Home,
  Link2,
  Mail,
  MapPin,
  MessageCircle,
  MessageSquare,
  Pencil,
  Phone,
  UserPlus,
} from "lucide-react";
import { formatPhone } from "@/lib/sanitize";
import { mailtoHref, sayNameLine, websiteDomain, websiteLabel } from "@/lib/profile/socialProfiles";
import { displayName, formalName, initials } from "@/lib/names";
import { NoAccountBadge } from "@/components/people/NoAccountBadge";
import { FamilySection } from "@/components/directory/FamilySection";
import { GroupBadge } from "@/components/directory/GroupBadge";
import { EDIT_MY_DETAILS_HREF, isOwnEntry } from "@/components/directory/ownEntry";
import {
  downloadVCard,
  formatBirthdayShort,
  relLabel,
  resolveAddress,
  householdPhoneLabel,
  showsHouseholdPhone,
} from "@/components/directory/utils";
import { LiveHideButton, LiveUnavailableNote, NOT_AVAILABLE, useLiveControls } from "@/components/directory/LiveDetailsContext";
import { useMessagesOn } from "@/components/layout/SidebarContext";
import { messagesHref } from "@/lib/messages/links";
import { BlockDialog } from "@/components/moderation/BlockDialog";
import { ContentMenu, type ContentMenuItem } from "@/components/moderation/ContentMenu";
import { ReportDialog, type ReportTarget } from "@/components/moderation/ReportDialog";
import { useBlocked } from "@/components/moderation/blocks";
import { blockedNotice, blockStateFailed, firstName, reportTitle, wherePosted } from "@/lib/reports/copy";
import { formatMonthYear, JOINED_LABEL, MEMBER_SINCE_LABEL, type MemberDates } from "@/lib/directory/memberSince";
import type { FamilyMemberLine } from "@/lib/family/links";
import type { DirectoryProfile, FamilyDirectoryFull } from "@/lib/types";
import type { ComponentType, ReactNode } from "react";

function ContactLine({
  icon: Icon,
  children,
  kind,
  alignTop,
}: {
  icon: ComponentType<{ className?: string }>;
  children: ReactNode;
  kind?: string;
  alignTop?: boolean;
}) {
  return (
    <div className={`flex gap-3 py-1.5 ${alignTop ? "items-start" : "items-center"}`}>
      <Icon
        className={`h-5 w-5 shrink-0 text-muted-foreground ${alignTop ? "mt-1" : ""}`}
        aria-hidden="true"
      />
      <span className="min-w-0 text-base">{children}</span>
      {kind && <span className="text-base text-muted-foreground">{kind}</span>}
    </div>
  );
}

const contactLink =
  "inline-flex min-h-11 items-center text-brand-primary-text font-semibold underline underline-offset-4 hover:text-foreground";
const telLink = `${contactLink} whitespace-nowrap`;

interface PersonCardProps {
  profile: DirectoryProfile;
  family: FamilyDirectoryFull | null;
  /** The signed-in person; omitted where the card previews the viewer's own entry. */
  viewerId?: string;
  /** The group whose directory shows the card, named in a saved contact's notes. */
  groupId?: string | null;
  /** The person's dates in the one group the directory shows; omitted in every other scope and in the preview. */
  dates?: MemberDates;
  /** Their parents and children in other households whom the viewer may see. */
  relatives?: readonly FamilyMemberLine[];
  /** Opens a relative's entry; answers undefined for one with none. */
  relativeOpener?: (personId: string) => (() => void) | undefined;
}

/**
 * Person detail: contact info plus a save-to-contacts action. Rendered in
 * the directory detail panels and the profile page's directory preview. For
 * someone who hides their details it holds the name, the photo and the menu,
 * and their family for the few the server sends it to.
 */
export function PersonCard({ profile, family, viewerId, groupId, dates, relatives, relativeOpener }: PersonCardProps) {
  const address = resolveAddress(profile, family);
  const hasBirthday = profile.birth_month && profile.birth_day;
  const live = useLiveControls()?.live;
  const birthdaySlot = live?.people[profile.id]?.birthday;
  const ownBirthday = live?.canHide.person === profile.id;
  const messagesOn = useMessagesOn();
  // Anyone else listed can be reported; only someone who can sign in posts, has the app to be messaged in, or can be blocked.
  const otherPerson = viewerId !== undefined && profile.id !== viewerId && profile.role !== "pending";
  const otherAccount = otherPerson && profile.has_login !== false;
  const canMessage = messagesOn && otherAccount && !profile.hidden;
  const { blocked, failed: blockReadFailed, retry, block, unblock } = useBlocked(otherAccount ? profile.id : null);
  const [reporting, setReporting] = useState<ReportTarget | null>(null);
  const menuButton = useRef<HTMLElement | null>(null);
  const [confirmingBlock, setConfirmingBlock] = useState(false);
  const name = firstName(profile);
  const ownEntry = isOwnEntry(profile, viewerId);
  const menu: ContentMenuItem[] = otherPerson
    ? [
        {
          label: "Report profile",
          onSelect: () =>
            setReporting({
              kind: "profile",
              id: profile.id,
              title: reportTitle("profile", name),
              where: wherePosted("profile"),
              writer: displayName(profile),
            }),
        },
        ...(otherAccount && blocked === false ? [{ label: `Block ${name}`, onSelect: () => setConfirmingBlock(true) }] : []),
      ]
    : [];
  const sayName = sayNameLine(profile.phonetic_first_name, profile.phonetic_last_name);
  // The database refuses anything else; checked again so no other scheme becomes a link.
  const website = profile.website_url?.startsWith("https://") ? profile.website_url : null;
  const addressUnavailable = !address && !!family && live?.households[family.id]?.address?.state === "unavailable";

  const avatar = (
    <Avatar className="h-20 w-20 shrink-0">
      {profile.avatar_url && <AvatarImage src={profile.avatar_url} alt={displayName(profile)} />}
      <AvatarFallback className="bg-brand-primary text-white text-2xl">{initials(profile)}</AvatarFallback>
    </Avatar>
  );

  return (
    <div className="space-y-3">
      {/* Header */}
      <div className="flex items-center gap-5">
        {profile.avatar_url ? (
          <PhotoButton src={profile.avatar_url} name={displayName(profile)} className="shrink-0 rounded-full">
            {avatar}
          </PhotoButton>
        ) : (
          avatar
        )}
        <div className="min-w-0 flex-1">
          <h2 className="font-serif text-2xl md:text-3xl font-medium leading-tight text-foreground">
            {displayName(profile)}
          </h2>
          {!profile.hidden &&
            profile.preferred_name &&
            profile.first_name &&
            profile.preferred_name !== profile.first_name && (
              <p className="text-base text-muted-foreground">
                ({formalName(profile)})
              </p>
            )}
          {sayName && (
            <p className="text-base text-muted-foreground">
              How to say it: <span className="italic text-foreground">{sayName}</span>
            </p>
          )}
          {family && (
            <p className="text-base text-muted-foreground">{family.family_name}</p>
          )}
          {profile.relationship && profile.relationship !== "primary" && !profile.hidden && (
            <Badge variant="outline" className="text-base mt-1 capitalize">
              {relLabel(profile.relationship, profile.gender)}
            </Badge>
          )}
          {profile.has_login === false && !profile.hidden && (
            <div className="mt-1">
              <NoAccountBadge className="text-base" />
            </div>
          )}
        </div>
        <ContentMenu returnFocus={menuButton} items={menu} className="self-start" />
      </div>

      {blocked && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-muted px-4 py-3"
        >
          <p className="text-base text-foreground">{blockedNotice(name)}</p>
          <Button variant="outline" onClick={() => void unblock()}>
            Unblock
          </Button>
        </div>
      )}

      {blockReadFailed && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-muted px-4 py-3"
        >
          <p className="text-base text-foreground">{blockStateFailed(name)}</p>
          <Button variant="outline" onClick={retry}>
            Try again
          </Button>
        </div>
      )}

      {!profile.hidden && (
        <>
          {/* Groups */}
          {profile.groups && profile.groups.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {profile.groups.map((g) => (
                <GroupBadge key={g.id} group={g} />
              ))}
            </div>
          )}

          <div>
            {/* Phones */}
            {profile.phone_mobile && (
              <div className="flex items-center gap-3 py-1.5">
                <Phone className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
                <a href={`tel:${profile.phone_mobile}`} className={telLink}>
                  {formatPhone(profile.phone_mobile)}
                </a>
                <span className="text-base text-muted-foreground">mobile</span>
                <a
                  href={`sms:${profile.phone_mobile}`}
                  className="ml-auto flex min-h-11 items-center gap-1.5 text-brand-primary-text hover:text-foreground"
                >
                  <MessageSquare className="h-5 w-5" aria-hidden="true" />
                  <span className="text-base font-medium">Text</span>
                </a>
              </div>
            )}
            {profile.phone_home && (
              <ContactLine icon={Home} kind="home">
                <a href={`tel:${profile.phone_home}`} className={telLink}>
                  {formatPhone(profile.phone_home)}
                </a>
              </ContactLine>
            )}
            {family?.phone_home && showsHouseholdPhone(profile, family) && (
              <ContactLine icon={Home} kind={householdPhoneLabel(family)}>
                <a href={`tel:${family.phone_home}`} className={telLink}>
                  {formatPhone(family.phone_home)}
                </a>
              </ContactLine>
            )}
            {profile.phone_work && (
              <ContactLine icon={Briefcase} kind="work">
                <a href={`tel:${profile.phone_work}`} className={telLink}>
                  {formatPhone(profile.phone_work)}
                </a>
              </ContactLine>
            )}

            {/* Email */}
            {profile.email && (
              <ContactLine icon={Mail}>
                <a href={mailtoHref(profile.email)} className={`${contactLink} break-all`}>
                  {profile.email}
                </a>
              </ContactLine>
            )}

            {profile.work_email && (
              <ContactLine icon={Mail} kind="Work email">
                <a href={mailtoHref(profile.work_email)} className={`${contactLink} break-all`}>
                  {profile.work_email}
                </a>
              </ContactLine>
            )}

            {website && (
              <ContactLine icon={Globe} kind={websiteLabel(profile.website_kind)}>
                <a href={website} target="_blank" rel="noopener noreferrer" className={`${contactLink} break-all`}>
                  {websiteDomain(website)}
                </a>
              </ContactLine>
            )}

            {/* Built on the server from the username, so the link is always on the service's own domain. */}
            {profile.social_profiles?.map((social) => (
              <ContactLine key={social.service} icon={Link2} kind={social.name}>
                <a href={social.url} target="_blank" rel="noopener noreferrer" className={`${contactLink} break-all`}>
                  {social.username}
                </a>
              </ContactLine>
            ))}

            <LiveUnavailableNote />

            {/* Address */}
            {addressUnavailable && <ContactLine icon={MapPin}>Address — {NOT_AVAILABLE}</ContactLine>}
            {address && (
              <ContactLine icon={MapPin} alignTop>
                <span>
                  {address.line1}
                  {address.line2 && (
                    <>
                      <br />
                      {address.line2}
                    </>
                  )}
                  <br />
                  {address.city}
                  {address.state && `, ${address.state}`}
                  {address.postal && ` ${address.postal}`}
                </span>
              </ContactLine>
            )}

            {/* Birthday */}
            {hasBirthday ? (
              <ContactLine icon={Cake}>
                Birthday — {formatBirthdayShort(profile.birth_month!, profile.birth_day!)}
                {ownBirthday && birthdaySlot?.state === "shown" && <LiveHideButton field="birthday" hidden={false} />}
              </ContactLine>
            ) : birthdaySlot?.state === "unavailable" ? (
              <ContactLine icon={Cake}>Birthday — {NOT_AVAILABLE}</ContactLine>
            ) : ownBirthday && birthdaySlot?.state === "hidden" ? (
              <ContactLine icon={Cake}>
                Birthday — not shown in the directory
                <LiveHideButton field="birthday" hidden />
              </ContactLine>
            ) : null}

            {/* Occupation */}
            {(profile.occupation || profile.employer) && (
              <ContactLine icon={Briefcase} alignTop>
                <span>
                  {profile.occupation}
                  {profile.employer && (
                    <span className="block text-base text-muted-foreground">
                      {profile.employer}
                    </span>
                  )}
                </span>
              </ContactLine>
            )}

            {/* The month and year only, also when a day is saved. */}
            {dates?.since && (
              <ContactLine icon={CalendarDays}>
                {MEMBER_SINCE_LABEL} {formatMonthYear(dates.since.year, dates.since.month)}
              </ContactLine>
            )}
            {dates?.joined && (
              <ContactLine icon={UserPlus}>
                {JOINED_LABEL} {formatMonthYear(dates.joined.year, dates.joined.month)}
              </ContactLine>
            )}
          </div>
        </>
      )}

      {relatives && <FamilySection people={relatives} openerFor={relativeOpener} />}

      {(ownEntry || !profile.hidden) && (
        <div className="flex flex-wrap gap-3 pt-3 border-t border-border">
          {ownEntry && (
            <Link href={EDIT_MY_DETAILS_HREF} className={buttonVariants()}>
              <Pencil aria-hidden="true" />
              Edit my details
            </Link>
          )}
          {canMessage && (
            <Link href={messagesHref({ with: profile.id })} className={buttonVariants({ variant: "outline" })}>
              <MessageCircle aria-hidden="true" />
              Message
            </Link>
          )}
          {!profile.hidden && (
            <Button
              variant="outline"
              onClick={() => downloadVCard(profile.id, groupId)}
              className="gap-2 text-brand-primary-text"
            >
              <Download className="h-4 w-4" />
              Save to my phone contacts
            </Button>
          )}
        </div>
      )}

      <ReportDialog target={reporting} onClose={() => setReporting(null)} finalFocus={menuButton} />
      <BlockDialog
        name={name}
        open={confirmingBlock}
        messagesOn={messagesOn}
        onOpenChange={setConfirmingBlock}
        finalFocus={menuButton}
        onConfirm={async () => {
          if (await block()) setConfirmingBlock(false);
        }}
      />
    </div>
  );
}
