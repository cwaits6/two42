import { reopenAfterReload } from "../../../modules/two42-mls/src/devReload";

import type { Mls } from "./device";
import type { Folder } from "./files";

/** Beside the people's folders, which are named for ids. */
export const RELOAD_NOTE = "dev-open-stores.json";

/**
 * The MLS module as Messages calls it. Outside the development build this is
 * the module itself, untouched. In it, a store the JavaScript before a code
 * reload left open can be opened again without quitting the app.
 */
export function messagesMls(mls: Mls | null, folder: Folder | null, dev: boolean): Mls | null {
  if (!dev || !mls || !folder) return mls;
  return reopenAfterReload(mls, {
    read: () => folder.read(RELOAD_NOTE),
    write: (text) => folder.write(RELOAD_NOTE, text),
  });
}
