import { Linking, StyleSheet, View } from "react-native";

import type { DirectoryHousehold, DirectoryPerson } from "@/data/types";
import { addressLines, monthDay } from "@/shared/format";
import { displayName, initials } from "@/shared/names";
import { formatPhone } from "@/shared/sanitize";
import { colors, space } from "@/theme/tokens";
import { Avatar, HouseholdPhoto } from "@/ui/Avatar";
import { Button } from "@/ui/Button";
import { Row, RowGroup } from "@/ui/Row";
import { Text } from "@/ui/Text";

/** Digits and a leading plus only, for a tel: or sms: link. */
const dialable = (phone: string) => phone.replace(/[^\d+]/g, "");

export function PersonDetail({ person, household }: { person: DirectoryPerson; household: DirectoryHousehold | null }) {
  const mobile = person.phone_mobile;
  const callable = mobile ?? person.phone_home ?? person.phone_work;
  const phones = [
    { label: "mobile", value: person.phone_mobile },
    { label: "home", value: person.phone_home },
    { label: "work", value: person.phone_work },
  ].filter((p): p is { label: string; value: string } => !!p.value);
  const address = addressLines(person);
  const birthday = monthDay(person.birth_month, person.birth_day);
  const work = [person.occupation, person.employer].filter(Boolean).join(" · ");

  return (
    <View style={styles.stack}>
      <View style={styles.head}>
        <Avatar initials={initials(person)} size={72} photo={person.avatar_url} />
        <Text variant="title" style={styles.center}>
          {displayName(person)}
        </Text>
        {household?.family_name ? (
          <Text variant="callout" color={colors.muted}>{`${household.family_name} household`}</Text>
        ) : null}
      </View>

      <View style={styles.actions}>
        {callable ? (
          <Button kind="secondary" label="Call" onPress={() => Linking.openURL(`tel:${dialable(callable)}`)} style={styles.action} />
        ) : null}
        {mobile ? (
          <Button kind="secondary" label="Text" onPress={() => Linking.openURL(`sms:${dialable(mobile)}`)} style={styles.action} />
        ) : null}
        {person.email ? (
          <Button kind="secondary" label="Email" onPress={() => Linking.openURL(`mailto:${person.email}`)} style={styles.action} />
        ) : null}
      </View>

      <RowGroup>
        {phones.map((phone) => (
          <Row
            key={phone.label}
            label={formatPhone(phone.value)}
            detail={phone.label}
            onPress={() => Linking.openURL(`tel:${dialable(phone.value)}`)}
            accessibilityHint="Calls this number"
          />
        ))}
        {person.email ? (
          <Row label={person.email} detail="email" onPress={() => Linking.openURL(`mailto:${person.email}`)} />
        ) : null}
        {address ? <Row label={address} detail="address" /> : null}
        {birthday ? <Row label={birthday} detail="birthday" /> : null}
        {work ? <Row label={work} detail="occupation" /> : null}
        {phones.length === 0 && !person.email && !address && !birthday && !work ? (
          <Row label="No contact details shared." />
        ) : null}
      </RowGroup>
    </View>
  );
}

export function HouseholdDetail({ household }: { household: DirectoryHousehold }) {
  const address = addressLines(household);
  return (
    <View style={styles.stack}>
      <HouseholdPhoto photo={household.photo_url} familyName={household.family_name} />
      <Text variant="title">{household.family_name ?? "Household"}</Text>
      <RowGroup>
        {household.phone_home ? (
          <Row
            label={formatPhone(household.phone_home)}
            detail="home"
            onPress={() => Linking.openURL(`tel:${dialable(household.phone_home!)}`)}
          />
        ) : null}
        {address ? <Row label={address} detail="address" /> : null}
        {!household.phone_home && !address ? <Row label="No contact details shared." /> : null}
      </RowGroup>
      <RowGroup title="People">
        {household.people.map((p) => {
          const detail = [
            p.relationship === "child" ? "Child" : null,
            p.phone_mobile ? `mobile ${formatPhone(p.phone_mobile)}` : null,
            p.noAccount && monthDay(p.birth_month, p.birth_day) ? `Birthday ${monthDay(p.birth_month, p.birth_day)}` : null,
          ]
            .filter(Boolean)
            .join(" · ");
          return (
            <Row
              key={p.id || displayName(p)}
              label={displayName(p)}
              detail={detail || null}
              leading={<Avatar initials={initials(p)} size={36} photo={p.avatar_url} />}
            />
          );
        })}
      </RowGroup>
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: space.lg },
  head: { alignItems: "center", gap: space.sm },
  center: { textAlign: "center" },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  action: { flexGrow: 1 },
});
