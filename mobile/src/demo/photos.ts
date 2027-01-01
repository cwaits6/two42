import Constants from "expo-constants";
import { Image, Platform } from "react-native";

import { DEMO_PEOPLE } from "./seedPeople";

// The demo church never reaches a database; any id stands in for it.
export const DEMO_ORG = "de000000-0000-0000-0000-000000000000";

const PICTURES = [require("../../assets/demo/person-1.png"), require("../../assets/demo/person-2.png")];
const HOUSEHOLD_PICTURE = require("../../assets/demo/household.png");

// One household has a photo and the rest have none, so both looks show in the simulator checks.
const HOUSEHOLD_WITH_PHOTO = "f0000000-0000-0000-0000-000000000005";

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

/** What a church admin did to a household's photo: picked one, or removed it. */
export type DemoHouseholdPhotos = ReadonlyMap<string, "picked" | null>;

/** The stored photo value a demo household's row carries, in the shape the app stores real ones. */
export function demoStoredHouseholdPhoto(householdId: string, changed?: DemoHouseholdPhotos): string | null {
  const has = changed?.has(householdId) ? changed.get(householdId) !== null : householdId === HOUSEHOLD_WITH_PHOTO;
  return has ? `https://demo.invalid/storage/v1/object/public/avatars/${DEMO_ORG}/families/${householdId}/photo.jpg` : null;
}

/** A bundled picture for each stored demo photo value, in place of a signed link. */
export function demoPhotoLinks(stored: string[], changed?: DemoHouseholdPhotos): Map<string, string> {
  const links = new Map<string, string>();
  for (const value of stored) {
    const id = /\/profiles\/([^/]+)\/avatar\.jpg$/.exec(value)?.[1];
    const household = /\/families\/([^/]+)\/photo\.jpg$/.exec(value)?.[1];
    if (!id && !household) continue;
    const picture = id
      ? PICTURES[(id.charCodeAt(id.length - 1) || 0) % PICTURES.length]
      : household && changed?.get(household) === "picked"
        ? MESSAGE_PHOTO
        : HOUSEHOLD_PICTURE;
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

/**
 * The same picture as one picked from the library, by an address that image tools can open. An Android release
 * build names a bundled picture by its resource alone, which only an image on a screen can use.
 */
export function demoPickedPhoto(): string | undefined {
  const uri = demoMessagePhoto()?.uri;
  if (!uri || Platform.OS !== "android" || uri.includes(":")) return uri;
  return `android.resource://${Constants.expoConfig?.android?.package}/drawable/${uri}`;
}
