import { Linking, StyleSheet, View } from "react-native";

import type { DirectoryHouseholdFull, DirectoryPerson, HouseholdFamilyMember, HouseholdMember } from "@/data/types";
import {
  formatAnniversary,
  formatBirthdayShort,
  householdPhoneLabel,
  relLabel,
  resolveAddress,
  showsHouseholdPhone,
} from "@/shared/directoryDates";
import type { FamilyMemberLine } from "@/shared/familyLinks";
import { childGradeLabel } from "@/shared/grade";
import { isChildWithoutAccount } from "@/shared/household";
import { formatMonthYear, JOINED_LABEL, MEMBER_SINCE_LABEL, type MemberDates } from "@/shared/memberSince";
import type { HideableField } from "@/shared/livePlan";
import { displayName, formalName, initials } from "@/shared/names";
import { isOwnEntry, isOwnHousehold } from "@/shared/ownEntry";
import { formatPhone } from "@/shared/sanitize";
import { mailtoHref, sayNameLine, websiteDomain, websiteLabel } from "@/shared/socialProfiles";
import { colors, radius, space } from "@/theme/tokens";
import { Avatar, HouseholdPhoto } from "@/ui/Avatar";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Row, RowGroup } from "@/ui/Row";
import { Text } from "@/ui/Text";

import { FamilySection, type FamilyFailure } from "./family/FamilySection";
import type { LiveControls } from "./useDirectory";

/** What a detail from the church's records shows when the records can't be reached. */
export const NOT_AVAILABLE = "Not available right now";
const NOT_SHOWN = "not shown in the directory";

/** Digits and a leading plus only, for a tel: or sms: link. */
const dialable = (phone: string) => phone.replace(/[^\d+]/g, "");
const call = (phone: string) => () => void Linking.openURL(`tel:${dialable(phone)}`);

const REL_ORDER: Record<string, number> = { primary: 0, spouse: 1, child: 2, parent: 3, sibling: 4 };
const relRank = (rel: string) => REL_ORDER[rel] ?? 9;

function addressText(a: { line1: string | null; line2: string | null; city: string | null; state: string | null; postal: string | null }) {
  const cityState = [a.city, a.state].filter(Boolean).join(", ");
  const cityLine = [cityState, a.postal].filter(Boolean).join(" ");
  return [a.line1, a.line2, cityLine].filter(Boolean).join("\n");
}

/** The member's own detail shown live: hide it from the directory, or show it again. */
function hideButton(controls: LiveControls | null, field: HideableField, hidden: boolean) {
  if (!controls) return undefined;
  const label = hidden ? "Show again" : "Don't show";
  return (
    <Button
      kind="plain"
      label={label}
      accessibilityLabel={`${label}: ${field}`}
      disabled={controls.busy}
      onPress={() => controls.hide(field, !hidden)}
    />
  );
}

/** On an entry, when nothing about its details from the church's records could be read. */
function LiveUnavailableNote({ controls }: { controls: LiveControls | null }) {
  if (!controls?.live.unavailable) return null;
  return (
    <Text variant="callout" color={colors.muted} accessibilityRole="alert">
      {`Details from your church's records: ${NOT_AVAILABLE}`}
    </Text>
  );
}

export function PersonDetail({
  person,
  household,
  viewerId,
  controls,
  onEdit,
  onSaveContact,
  onMessage,
  blocked,
  dates,
  relatives = [],
  relativesFailed,
  onOpenRelative,
}: {
  person: DirectoryPerson;
  household: DirectoryHouseholdFull | null;
  /** The person's dates in the one group the directory shows; left out at every other scope. */
  dates?: MemberDates;
  /** The signed-in member; left out where the entry previews their own. */
  viewerId?: string;
  controls: LiveControls | null;
  onEdit?: () => void;
  onSaveContact?: (person: DirectoryPerson) => void;
  /** Starts a direct message with them; left out when the viewer can't message this person. */
  onMessage?: () => void;
  /** Set when the viewer blocked this person: a notice with Unblock. */
  blocked?: { firstName: string; onUnblock: () => void };
  /** Their parents and children in other households that the viewer may see. */
  relatives?: readonly FamilyMemberLine[];
  relativesFailed?: FamilyFailure | null;
  onOpenRelative?: (personId: string) => (() => void) | undefined;
}) {
  const mobile = person.phone_mobile;
  const email = person.email;
  const workEmail = person.work_email;
  const callable = mobile ?? person.phone_home ?? person.phone_work;
  const address = resolveAddress(person, household);
  const live = controls?.live;
  const birthdaySlot = live?.people[person.id]?.birthday;
  const ownBirthday = live?.canHide.person === person.id;
  const hasBirthday = !!(person.birth_month && person.birth_day);
  const addressUnavailable = !address && !!household && live?.households[household.id]?.address?.state === "unavailable";
  const householdPhone = household?.phone_home && showsHouseholdPhone(person, household) ? household.phone_home : null;
  const sayName = sayNameLine(person.phonetic_first_name, person.phonetic_last_name);
  // The database refuses anything else; checked again so no other scheme is opened.
  const website = person.website_url?.startsWith("https://") ? person.website_url : null;
  const socials = person.social_profiles ?? [];
  const showsFormal = !!person.preferred_name && !!person.first_name && person.preferred_name !== person.first_name;
  const birthdayRow = hasBirthday ? (
    <Row
      label={`Birthday — ${formatBirthdayShort(person.birth_month!, person.birth_day!)}`}
      trailing={ownBirthday && birthdaySlot?.state === "shown" ? hideButton(controls, "birthday", false) : undefined}
    />
  ) : birthdaySlot?.state === "unavailable" ? (
    <Row label={`Birthday — ${NOT_AVAILABLE}`} />
  ) : ownBirthday && birthdaySlot?.state === "hidden" ? (
    <Row label={`Birthday — ${NOT_SHOWN}`} trailing={hideButton(controls, "birthday", true)} />
  ) : null;
  const blockedNotice = blocked ? (
    <Card testID="person-blocked">
      <Text variant="body">{`You blocked ${blocked.firstName}. Their posts are hidden from you, except anonymous ones and posts in groups where you lead or moderate.`}</Text>
      <Button kind="secondary" label="Unblock" accessibilityLabel={`Unblock ${blocked.firstName}`} onPress={blocked.onUnblock} testID="person-unblock" />
    </Card>
  ) : null;
  const editButton =
    isOwnEntry(person, viewerId) && onEdit ? (
      <Button label="Edit my details" onPress={onEdit} style={styles.action} testID="edit-my-details" />
    ) : null;

  // Someone hidden from the directory shows by name and photo alone.
  if (person.hidden) {
    return (
      <View style={styles.stack}>
        <View style={styles.head}>
          <Avatar initials={initials(person)} size={72} photo={person.avatar_url} viewName={displayName(person)} />
          <Text variant="title" style={styles.center}>
            {displayName(person)}
          </Text>
        </View>
        {blockedNotice}
        <FamilySection relatives={relatives} failed={relativesFailed} onOpen={onOpenRelative} />
        {editButton ? <View style={styles.actions}>{editButton}</View> : null}
      </View>
    );
  }

  const since = dates?.since ?? null;
  const joined = dates?.joined ?? null;
  const nothing =
    !since && !joined &&
    !mobile && !person.phone_home && !householdPhone && !person.phone_work && !person.email && !address && !addressUnavailable &&
    !birthdayRow && !person.occupation && !person.employer && !person.work_email && !website && socials.length === 0;

  return (
    <View style={styles.stack}>
      <View style={styles.head}>
        <Avatar initials={initials(person)} size={72} photo={person.avatar_url} viewName={displayName(person)} />
        <Text variant="title" style={styles.center}>
          {displayName(person)}
        </Text>
        {showsFormal ? <Text variant="callout" color={colors.muted}>{`(${formalName(person)})`}</Text> : null}
        {sayName ? (
          <Text variant="callout" color={colors.muted} style={styles.center}>
            {"How to say it: "}
            <Text variant="callout" style={styles.sayName}>
              {sayName}
            </Text>
          </Text>
        ) : null}
        {household?.family_name ? (
          <Text variant="callout" color={colors.muted}>{`${household.family_name} household`}</Text>
        ) : null}
        {person.relationship && person.relationship !== "primary" ? (
          <View style={styles.chip}>
            <Text variant="label" color={colors.subtle}>
              {relLabel(person.relationship, person.gender)}
            </Text>
          </View>
        ) : null}
      </View>

      {blockedNotice}

      {person.groups.length > 0 ? (
        <View style={styles.chips} accessibilityLabel={`Teams: ${person.groups.map((g) => g.name).join(", ")}`}>
          {person.groups.map((team) => (
            <View key={team.id} style={styles.chip}>
              <Text variant="label" color={colors.subtle}>
                {team.name}
              </Text>
            </View>
          ))}
        </View>
      ) : null}

      <View style={styles.actions}>
        {onMessage ? <Button label="Message" onPress={onMessage} style={styles.action} testID="person-message" /> : null}
        {callable ? <Button kind="secondary" label="Call" onPress={call(callable)} style={styles.action} /> : null}
        {mobile ? (
          <Button kind="secondary" label="Text" onPress={() => Linking.openURL(`sms:${dialable(mobile)}`)} style={styles.action} />
        ) : null}
        {email ? (
          <Button kind="secondary" label="Email" onPress={() => Linking.openURL(mailtoHref(email))} style={styles.action} />
        ) : null}
      </View>

      <LiveUnavailableNote controls={controls} />

      <RowGroup>
        {mobile ? <Row label={formatPhone(mobile)} detail="mobile" onPress={call(mobile)} accessibilityHint="Calls this number" /> : null}
        {person.phone_home ? (
          <Row label={formatPhone(person.phone_home)} detail="home" onPress={call(person.phone_home)} accessibilityHint="Calls this number" />
        ) : null}
        {householdPhone && household ? (
          <Row
            label={formatPhone(householdPhone)}
            detail={householdPhoneLabel(household)}
            onPress={call(householdPhone)}
            accessibilityHint="Calls this number"
          />
        ) : null}
        {person.phone_work ? (
          <Row label={formatPhone(person.phone_work)} detail="work" onPress={call(person.phone_work)} accessibilityHint="Calls this number" />
        ) : null}
        {email ? (
          <Row label={email} detail="email" onPress={() => Linking.openURL(mailtoHref(email))} />
        ) : null}
        {workEmail ? (
          <Row label={workEmail} detail="Work email" onPress={() => Linking.openURL(mailtoHref(workEmail))} />
        ) : null}
        {website ? (
          <Row
            label={websiteDomain(website)}
            detail={websiteLabel(person.website_kind)}
            onPress={() => Linking.openURL(website)}
            accessibilityHint="Opens the website"
          />
        ) : null}
        {/* Built on the server from the username, so the link is always on the service's own domain. */}
        {socials.map((social) => (
          <Row
            key={social.service}
            label={social.username}
            detail={social.name}
            onPress={() => Linking.openURL(social.url)}
            accessibilityHint={`Opens the ${social.name} profile`}
          />
        ))}
        {addressUnavailable ? <Row label={`Address — ${NOT_AVAILABLE}`} /> : null}
        {address ? <Row label={addressText(address)} detail="address" /> : null}
        {birthdayRow}
        {person.occupation || person.employer ? (
          <Row label={person.occupation ?? person.employer ?? ""} detail={person.occupation ? person.employer : null} />
        ) : null}
        {since ? <Row label={`${MEMBER_SINCE_LABEL} ${formatMonthYear(since.year, since.month)}`} testID="person-member-since" /> : null}
        {joined ? <Row label={`${JOINED_LABEL} ${formatMonthYear(joined.year, joined.month)}`} testID="person-joined" /> : null}
        {nothing ? <Row label="No contact details shared." /> : null}
      </RowGroup>

      <FamilySection relatives={relatives} failed={relativesFailed} onOpen={onOpenRelative} />

      <View style={styles.actions}>
        {editButton}
        {onSaveContact ? (
          <Button
            kind="secondary"
            label="Save to my phone contacts"
            onPress={() => onSaveContact(person)}
            style={styles.action}
            testID="save-contact"
          />
        ) : null}
      </View>
    </View>
  );
}

export function HouseholdDetail({
  household,
  people,
  viewerFamilyId,
  today,
  controls,
  onOpenPerson,
  onEdit,
}: {
  household: DirectoryHouseholdFull;
  /** Everyone the member may open an entry for; someone outside it is listed and can't be opened. */
  people: readonly DirectoryPerson[];
  viewerFamilyId: string | null;
  /** The church's calendar date, for a child's grade. */
  today: Date;
  controls: LiveControls | null;
  onOpenPerson?: (person: DirectoryPerson) => void;
  onEdit?: () => void;
}) {
  const live = controls?.live;
  const slots = live?.households[household.id];
  const own = live?.canHide.household === household.id;
  const hasSpouse =
    household.members.some((m) => m.relationship === "spouse") ||
    household.family_members_list.some((fm) => fm.relationship === "spouse");
  const showAnniversary = !!(household.anniversary_month && household.anniversary_day && hasSpouse);
  const fallback = (shown: boolean, state: string | undefined) =>
    shown ? null : state === "unavailable" ? NOT_AVAILABLE : own && state === "hidden" ? NOT_SHOWN : null;
  const addressFallback = fallback(!!household.address_line1, slots?.address?.state);
  const anniversaryFallback = fallback(showAnniversary || !hasSpouse, slots?.anniversary?.state);

  const byRank = <T extends HouseholdMember | HouseholdFamilyMember>(rows: T[]) =>
    [...rows].sort((a, b) => relRank(a.relationship) - relRank(b.relationship));
  const members = byRank(household.members);
  // A record someone with an account claimed is already listed as that person.
  const listed = byRank(household.family_members_list.filter((fm) => !fm.claimed_profile_id));
  const hasDetails = !!(household.phone_home || household.address_line1 || showAnniversary || addressFallback || anniversaryFallback);

  return (
    <View style={styles.stack}>
      <HouseholdPhoto photo={household.photo_url} familyName={household.family_name} />
      <Text variant="title">{household.family_name ?? "Household"}</Text>
      <LiveUnavailableNote controls={controls} />
      <RowGroup title="People">
        {members.map((m) => {
          const entry = people.find((p) => p.id === m.id);
          const detail = m.phone_mobile
            ? `${formatPhone(m.phone_mobile)} · mobile`
            : m.relationship !== "primary"
              ? relLabel(m.relationship, entry?.gender)
              : null;
          return (
            <Row
              key={m.id}
              label={displayName(m)}
              detail={detail}
              leading={<Avatar initials={initials(m)} size={36} photo={m.avatar_url} />}
              onPress={entry && onOpenPerson ? () => onOpenPerson(entry) : undefined}
            />
          );
        })}
        {listed.map((fm) => (
          <Row
            key={fm.id}
            label={displayName(fm)}
            detail={
              childGradeLabel(fm, today) ??
              (live?.children[fm.id]?.grade?.state === "unavailable" ? `Grade — ${NOT_AVAILABLE}` : null) ??
              (isChildWithoutAccount(fm) ? null : relLabel(fm.relationship))
            }
            leading={<Avatar initials={initials(fm)} size={36} photo={fm.avatar_url} />}
          />
        ))}
      </RowGroup>
      {hasDetails ? (
        <RowGroup>
          {household.phone_home ? (
            <Row
              label={formatPhone(household.phone_home)}
              detail={householdPhoneLabel(household)}
              onPress={call(household.phone_home)}
              accessibilityHint="Calls this number"
            />
          ) : null}
          {household.address_line1 ? (
            <Row
              label={addressText({
                line1: household.address_line1,
                line2: household.address_line2,
                city: household.city,
                state: household.state,
                postal: household.postal_code,
              })}
              detail="address"
              trailing={own && slots?.address?.state === "shown" ? hideButton(controls, "address", false) : undefined}
            />
          ) : null}
          {addressFallback ? (
            <Row
              label={`Address — ${addressFallback}`}
              trailing={addressFallback !== NOT_AVAILABLE ? hideButton(controls, "address", true) : undefined}
            />
          ) : null}
          {showAnniversary ? (
            <Row
              label={`Anniversary — ${formatAnniversary(household.anniversary_month!, household.anniversary_day!, household.anniversary_year)}`}
              trailing={own && slots?.anniversary?.state === "shown" ? hideButton(controls, "anniversary", false) : undefined}
            />
          ) : null}
          {anniversaryFallback ? (
            <Row
              label={`Anniversary — ${anniversaryFallback}`}
              trailing={anniversaryFallback !== NOT_AVAILABLE ? hideButton(controls, "anniversary", true) : undefined}
            />
          ) : null}
        </RowGroup>
      ) : null}
      {isOwnHousehold(household, viewerFamilyId) && onEdit ? (
        <Button label="Edit household" onPress={onEdit} testID="edit-household" />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: space.lg },
  head: { alignItems: "center", gap: space.sm },
  center: { textAlign: "center" },
  sayName: { fontStyle: "italic" },
  chips: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: space.sm },
  chip: { paddingHorizontal: space.md, paddingVertical: space.xs, borderRadius: radius.pill, backgroundColor: colors.sunken },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  action: { flexGrow: 1 },
});
