import { StyleSheet } from "react-native";

import { HOSTED_BY, orderedHosts, type EventHosts } from "@/shared/coHosts";
import { displayName, initials } from "@/shared/names";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { AdaptiveRow, adaptiveText } from "@/ui/AdaptiveRow";
import { Avatar } from "@/ui/Avatar";
import { Card } from "@/ui/Card";
import { Text } from "@/ui/Text";

/** The person who made the event, then its co-hosts; nothing when there is no one to name. */
export function HostedBy({ hosts }: { hosts: EventHosts | "unavailable" }) {
  const colors = useColors();
  if (hosts === "unavailable") {
    return (
      <Card>
        <Text variant="callout" color={colors.muted}>
          Hosts unavailable. Try again later.
        </Text>
      </Card>
    );
  }
  const people = orderedHosts(hosts);
  if (people.length === 0) return null;
  return (
    <Card testID="hosted-by">
      <Text variant="heading">{HOSTED_BY}</Text>
      {people.map((person) => (
        <AdaptiveRow key={person.id} style={styles.person}>
          <Avatar initials={initials(person)} size={40} photo={person.avatar_url} />
          <Text variant="body" style={adaptiveText}>
            {displayName(person)}
          </Text>
        </AdaptiveRow>
      ))}
    </Card>
  );
}

const styles = StyleSheet.create({ person: { gap: space.md } });
