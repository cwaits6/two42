import { MIN_TARGET, space } from "@/theme/tokens";

/** The widest the chip is allowed on a wide window, where the header has room to spare. */
const WIDEST_CHIP = 420;
const NARROWEST_CHIP = 120;

/**
 * The width left for the group chip in a tab's header: the window less the
 * header's side margins, the profile button, the add button when there is one,
 * and the gaps between them.
 */
export function chipMaxWidth(windowWidth: number, hasAdd: boolean): number {
  const buttons = MIN_TARGET + (hasAdd ? MIN_TARGET + space.sm : 0);
  const room = windowWidth - 2 * space.lg - buttons - space.md;
  return Math.max(NARROWEST_CHIP, Math.min(WIDEST_CHIP, Math.floor(room)));
}
