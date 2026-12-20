import { MIN_TARGET, space } from "@/theme/tokens";

/** The widest the chip is allowed on a wide window, where the header has room to spare. */
const WIDEST_CHIP = 420;
const NARROWEST_CHIP = 120;

/**
 * The width left for the group chip in a tab's header: the window less the
 * header's side margins, the profile button, the screen's own buttons (an add,
 * a More menu), and the gaps between them.
 */
export function chipMaxWidth(windowWidth: number, screenButtons: number): number {
  const buttons = MIN_TARGET + screenButtons * (MIN_TARGET + space.sm);
  const room = windowWidth - 2 * space.lg - buttons - space.md;
  return Math.max(NARROWEST_CHIP, Math.min(WIDEST_CHIP, Math.floor(room)));
}
