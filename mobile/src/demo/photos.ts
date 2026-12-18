import { Image } from "react-native";

import { DEMO_PEOPLE } from "./seedPeople";

// The demo church never reaches a database; any id stands in for it.
export const DEMO_ORG = "de000000-0000-0000-0000-000000000000";

const PICTURES = [require("../../assets/demo/person-1.png"), require("../../assets/demo/person-2.png")];

/** The seed's own church admin: Local Admin, who leads Group A and is in Group B. */
export const DEMO_ADMIN_ID = "a0000000-0000-0000-0000-000000000001";

// Some households keep their initials, so both looks show in the simulator checks.
const WITHOUT_PHOTO = new Set(["Placeholder", "Seedly", "Stubbins"]);

/** The stored photo value a demo person's row carries, in the shape the app stores real ones. */
export function demoStoredPhoto(personId: string): string | null {
  const seeded = DEMO_PEOPLE.find((p) => p.id === personId);
  if (personId !== DEMO_ADMIN_ID && (!seeded?.email || WITHOUT_PHOTO.has(seeded.last_name))) return null;
  return `https://demo.invalid/storage/v1/object/public/avatars/${DEMO_ORG}/profiles/${personId}/avatar.jpg`;
}

/** A bundled picture for each stored demo photo value, in place of a signed link. */
export function demoPhotoLinks(stored: string[]): Map<string, string> {
  const links = new Map<string, string>();
  for (const value of stored) {
    const id = /\/profiles\/([^/]+)\/avatar\.jpg$/.exec(value)?.[1];
    if (!id) continue;
    const picture = PICTURES[(id.charCodeAt(id.length - 1) || 0) % PICTURES.length];
    const uri = Image.resolveAssetSource(picture)?.uri;
    if (uri) links.set(value, uri);
  }
  return links;
}

const MESSAGE_PHOTO = require("../../assets/demo/photo-1.jpg");

/** The bundled picture the demo build sends and shows as a message photo: 1200 by 900. */
export function demoMessagePhoto(): { uri: string; w: number; h: number } | null {
  const uri = Image.resolveAssetSource(MESSAGE_PHOTO)?.uri;
  return uri ? { uri, w: 1200, h: 900 } : null;
}
