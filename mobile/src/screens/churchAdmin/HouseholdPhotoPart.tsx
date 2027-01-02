import { useRef, useState } from "react";

import type { WriteResult } from "@/data/backend";
import type { ChurchHousehold, HouseholdPhotoSaved } from "@/data/churchHouseholdsBackend";
import { photoLinks } from "@/data/photoLinks";
import { logError } from "@/log";
import type { NoticeMessage } from "@/screens/groupSettings/Notice";
import { rosterChanged } from "@/screens/groupSettings/peopleChanges";
import { pickHouseholdJpeg } from "@/screens/pickPhoto";
import { backend } from "@/services";
import { failureMessage } from "@/shared/errorCopy";
import { useColors } from "@/theme/useColors";
import { HouseholdPhoto } from "@/ui/Avatar";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Text } from "@/ui/Text";

const ROUTE = "/profile/admin/households/[id]";

/** A household's photo, and the buttons that add, replace and remove it. */
export function HouseholdPhotoPart({
  household,
  onNotice,
  onChanged,
}: {
  household: ChurchHousehold;
  onNotice: (notice: NoticeMessage) => void;
  /** Reads the household again. */
  onChanged: () => void;
}) {
  const colors = useColors();
  const [busy, setBusy] = useState<"upload" | "remove" | null>(null);
  // State lags a second tap made before the next render; the ref does not.
  const inFlight = useRef(false);
  const stored = household.photo_url;

  async function run(what: "upload" | "remove", write: () => Promise<WriteResult | HouseholdPhotoSaved | null>, saved: string) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(what);
    const result = await write().catch((error: unknown): Extract<WriteResult, { ok: false }> => {
      logError("Household photo change failed", error, { route: ROUTE, step: what });
      return { ok: false, message: failureMessage(`${what} the household photo`) };
    });
    inFlight.current = false;
    setBusy(null);
    if (!result) return;
    onNotice(result.ok ? { ok: true, message: saved } : { ok: false, message: result.message });
    if (!result.ok && !result.changed) return;
    // A household's photo is always stored under the same value, so a link signed for the one before, or a
    // failure to sign it while there was none, must not be reused.
    const now = "stored" in result ? result.stored : stored;
    if (now) photoLinks.forget(now);
    onChanged();
    rosterChanged();
  }

  const choose = () =>
    void run(
      "upload",
      async () => {
        const jpeg = await pickHouseholdJpeg();
        return jpeg && backend.uploadHouseholdPhoto(household.id, jpeg);
      },
      "Household photo updated.",
    );
  const remove = () => void run("remove", () => backend.removeHouseholdPhoto(household.id), "Household photo removed.");

  return (
    <Card testID="household-photo-part">
      <Text variant="heading">Household photo</Text>
      <HouseholdPhoto photo={stored} familyName={household.family_name} />
      <Button
        kind="secondary"
        icon="photo"
        label={busy === "upload" ? "Uploading…" : stored ? "Replace photo" : "Add photo"}
        busy={busy === "upload"}
        disabled={busy !== null}
        onPress={choose}
        testID="household-photo-choose"
      />
      {stored ? (
        <Button
          kind="danger"
          icon="delete"
          label="Remove photo"
          busy={busy === "remove"}
          disabled={busy !== null}
          onPress={remove}
          testID="household-photo-remove"
        />
      ) : null}
      <Text variant="callout" color={colors.muted}>
        Shown on the household&apos;s directory card in place of individual avatars.
      </Text>
    </Card>
  );
}
