import { Image } from "expo-image";
import { useState, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import type { DeletedContentReport, EarlierMessage, OpenContentReport, OpenReport, RemovedReport } from "@/data/churchReports";
import { deleteLabel, KIND_LABEL } from "@/shared/reportCopy";
import {
  contentWhere,
  contentWriter,
  DELETE_MESSAGE_LABEL,
  EARLIER_PHOTO,
  messagePhotoLabel,
  messageReportedByLine,
  missingPhotosLine,
  NO_SENDER,
  personName,
  profilePhotoLabel,
  removedPhotos,
  reportedByLine,
  resolvedByLine,
  TEXT_UNAVAILABLE,
} from "@/shared/reportListCopy";
import { themedStyles } from "@/theme/themedStyles";
import { MIN_TARGET, radius, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { PhotoViewer } from "@/ui/PhotoViewer";
import { Text } from "@/ui/Text";

type CardActions = {
  timeZone: string;
  /** Another report is being acted on, so this one waits. */
  disabled: boolean;
  onDelete: () => void;
  onDismiss: () => void;
};

function Muted({ children, testID }: { children: ReactNode; testID?: string }) {
  const colors = useColors();
  return (
    <Text variant="callout" color={colors.muted} testID={testID}>
      {children}
    </Text>
  );
}

function Kind({ label }: { label: string }) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <View style={styles.kind}>
      <Text variant="label" color={colors.subtle}>
        {label}
      </Text>
    </View>
  );
}

type ReportPhoto = { link: string; label: string };

function Thumbnail({ photo, onOpen, onFail, testID }: { photo: ReportPhoto; onOpen: () => void; onFail: () => void; testID?: string }) {
  const styles = useStyles();
  const [ratio, setRatio] = useState(1);
  return (
    <Pressable
      accessibilityRole="imagebutton"
      accessibilityLabel={photo.label}
      accessibilityHint="Opens the photo full screen"
      onPress={onOpen}
      testID={testID}
      style={({ pressed }) => [styles.photo, { aspectRatio: ratio }, pressed && styles.pressed]}
    >
      <Image
        testID="report-photo"
        source={{ uri: photo.link }}
        // A reported photo is never kept on the phone.
        cachePolicy="none"
        contentFit="contain"
        accessible={false}
        onLoad={(e) => {
          if (e.source.width > 0 && e.source.height > 0) setRatio(e.source.width / e.source.height);
        }}
        onError={onFail}
        style={StyleSheet.absoluteFill}
      />
    </Pressable>
  );
}

/** The photos sent with a report, each opening full screen, and how many of `count` can't be shown. */
function Photos({ photos, count, testID }: { photos: ReportPhoto[]; count: number; testID: string }) {
  const styles = useStyles();
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set());
  const [viewing, setViewing] = useState<string | null>(null);
  const shown = photos.filter((photo) => !failed.has(photo.link));
  const missing = count - shown.length;
  // By label: a new read of the page signs every link again.
  const at = shown.findIndex((photo) => photo.label === viewing);
  if (count === 0) return null;
  return (
    <View style={styles.part}>
      {shown.length > 0 ? (
        <View style={styles.photos}>
          {shown.map((photo, index) => (
            <Thumbnail
              key={photo.label}
              photo={photo}
              onOpen={() => setViewing(photo.label)}
              onFail={() => setFailed((links) => new Set(links).add(photo.link))}
              testID={`${testID}-${index + 1}`}
            />
          ))}
        </View>
      ) : null}
      {missing > 0 ? <Muted>{missingPhotosLine(missing)}</Muted> : null}
      <PhotoViewer photos={shown} startIndex={Math.max(at, 0)} visible={at >= 0} onClose={() => setViewing(null)} />
    </View>
  );
}

function Quote({ children }: { children: string }) {
  const styles = useStyles();
  return (
    <View style={styles.quote}>
      <Text variant="body">{children}</Text>
    </View>
  );
}

function Note({ note }: { note: string | null }) {
  if (!note) return null;
  return (
    <Text variant="body">
      <Text variant="bodyStrong">Note: </Text>
      {note}
    </Text>
  );
}

function Earlier({ messages }: { messages: EarlierMessage[] }) {
  const styles = useStyles();
  if (messages.length === 0) return null;
  return (
    <View style={styles.part}>
      <Text variant="bodyStrong" accessibilityRole="header">
        Earlier messages
      </Text>
      {messages.map((message) => (
        <View key={message.position} style={styles.earlier} testID="earlier-message">
          <Text variant="bodyStrong">{personName(message.sender, NO_SENDER)}</Text>
          {message.body ? <Text variant="body">{message.body}</Text> : null}
          {message.has_photo ? <Muted>{EARLIER_PHOTO}</Muted> : null}
        </View>
      ))}
    </View>
  );
}

/** One under the other at every text size: side by side, the two labels don't fit a narrow phone. */
function Actions({ id, deletes, disabled, onDelete, onDismiss }: { id: string; deletes: string | null } & Omit<CardActions, "timeZone">) {
  const styles = useStyles();
  return (
    <View style={styles.actions}>
      {deletes ? (
        <Button kind="danger" icon="delete" label={deletes} disabled={disabled} onPress={onDelete} testID={`report-delete-${id}`} />
      ) : null}
      <Button kind="secondary" icon="close" label="Dismiss" disabled={disabled} onPress={onDismiss} testID={`report-dismiss-${id}`} />
    </View>
  );
}

export function MessageReportCard({ report, links, timeZone, ...actions }: { report: OpenReport; links: string[] } & CardActions) {
  const styles = useStyles();
  const photos = links.map((link, index) => ({ link, label: messagePhotoLabel(index, report.photo_count) }));
  return (
    <Card style={styles.card} testID={`report-${report.id}`}>
      <View style={styles.head}>
        <Kind label={KIND_LABEL.message} />
        <Text variant="heading">{`From ${personName(report.sender, NO_SENDER)}`}</Text>
        <Muted>{messageReportedByLine(report.reporter, report.created_at, timeZone)}</Muted>
      </View>
      <Earlier messages={report.earlier} />
      <View style={styles.part}>
        {report.earlier.length > 0 ? (
          <Text variant="bodyStrong" accessibilityRole="header">
            Reported message
          </Text>
        ) : null}
        {report.reported_text ? <Quote>{report.reported_text}</Quote> : null}
        <Photos photos={photos} count={report.photo_count} testID={`report-photo-${report.id}`} />
      </View>
      <Note note={report.note} />
      <Actions id={report.id} deletes={report.message_deleted ? null : DELETE_MESSAGE_LABEL} {...actions} />
    </Card>
  );
}

/** What was reported, as it read then, and who wrote it. */
function ContentCopy({ report, children }: { report: OpenContentReport | DeletedContentReport; children?: ReactNode }) {
  const styles = useStyles();
  const writer = contentWriter(report);
  return (
    <View style={styles.copy} testID="content-copy">
      {writer ? <Text variant="bodyStrong">{writer}</Text> : null}
      {report.text ? <Text variant="body">{report.text}</Text> : null}
      {report.text === null ? <Muted>{TEXT_UNAVAILABLE}</Muted> : null}
      {children}
    </View>
  );
}

export function ContentReportCard({
  report,
  link,
  timeZone,
  ...actions
}: { report: OpenContentReport; /** A signed link to a reported profile's photo. */ link?: string } & CardActions) {
  const styles = useStyles();
  return (
    <Card style={styles.card} testID={`report-${report.id}`}>
      <View style={styles.head}>
        <Kind label={KIND_LABEL[report.kind]} />
        <Text variant="heading">{contentWhere(report)}</Text>
        <Muted>{reportedByLine(report.reporter, report.created_at, timeZone)}</Muted>
      </View>
      <Note note={report.note} />
      <ContentCopy report={report}>
        {link ? <Photos photos={[{ link, label: profilePhotoLabel(report.text) }]} count={1} testID={`report-photo-${report.id}`} /> : null}
      </ContentCopy>
      <Actions id={report.id} deletes={report.kind !== "profile" || report.has_photo ? deleteLabel(report.kind) : null} {...actions} />
    </Card>
  );
}

export function RemovedMessageCard({ report, timeZone }: { report: RemovedReport; timeZone: string }) {
  const styles = useStyles();
  return (
    <Card style={styles.card} testID={`removed-${report.id}`}>
      <Text variant="heading">{`From ${personName(report.sender, NO_SENDER)}`}</Text>
      {report.reported_text ? <Quote>{report.reported_text}</Quote> : <Text variant="body">{removedPhotos(report.photo_count)}</Text>}
      <Muted>{resolvedByLine("Removed", report.resolver, report.resolved_at, timeZone)}</Muted>
    </Card>
  );
}

export function DeletedContentCard({ report, timeZone }: { report: DeletedContentReport; timeZone: string }) {
  const styles = useStyles();
  return (
    <Card style={styles.card} testID={`removed-${report.id}`}>
      <View style={styles.head}>
        <Kind label={KIND_LABEL[report.kind]} />
        <Text variant="heading">{contentWhere(report)}</Text>
      </View>
      <ContentCopy report={report} />
      <Muted>{resolvedByLine("Deleted", report.resolver, report.resolved_at, timeZone)}</Muted>
    </Card>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    card: { gap: space.lg },
    head: { gap: space.xs },
    part: { gap: space.sm },
    kind: {
      alignSelf: "flex-start",
      borderRadius: radius.pill,
      borderWidth: 1,
      borderColor: colors.hairline,
      paddingHorizontal: space.md,
      paddingVertical: 2,
      marginBottom: space.xs,
    },
    quote: {
      borderRadius: radius.sm,
      borderLeftWidth: 4,
      borderLeftColor: colors.hairline,
      backgroundColor: colors.panel,
      paddingHorizontal: space.lg,
      paddingVertical: space.md,
    },
    copy: {
      gap: space.sm,
      borderRadius: radius.sm,
      borderWidth: 1,
      borderColor: colors.hairline,
      backgroundColor: colors.panel,
      paddingHorizontal: space.lg,
      paddingVertical: space.md,
    },
    earlier: {
      gap: space.xs,
      borderRadius: radius.sm,
      borderWidth: 1,
      borderColor: colors.hairline,
      paddingHorizontal: space.lg,
      paddingVertical: space.md,
    },
    photos: { flexDirection: "row", flexWrap: "wrap", gap: space.md },
    photo: {
      height: 220,
      minWidth: MIN_TARGET,
      maxWidth: "100%",
      borderRadius: radius.sm,
      borderWidth: 1,
      borderColor: colors.hairline,
      overflow: "hidden",
    },
    pressed: { opacity: 0.8 },
    actions: { gap: space.sm },
  }),
);
