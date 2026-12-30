import type { PasskeyAdded } from "@/auth/passkeys";

import { PASSKEY_COPY as COPY, TOO_OLD } from "./passkeyCopy";

/** Why no passkey was added; cancelling is the person's own choice, so it says nothing. */
export function refusal(why: Extract<PasskeyAdded, { ok: false }>["why"]): string | null {
  return { cancelled: null, excluded: COPY.excluded, full: COPY.full, too_old: TOO_OLD, failed: COPY.notAdded }[why];
}
