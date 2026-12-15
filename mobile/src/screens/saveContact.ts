import { Contact } from "expo-contacts";
import { Directory, File, Paths } from "expo-file-system";
import { Alert, Platform } from "react-native";

import { photoLinks } from "@/data/photoLinks";
import type { DirectoryHouseholdFull, DirectoryPerson } from "@/data/types";
import { logWarn } from "@/log";

import { contactFromPerson } from "./contactFromPerson";

const ROUTE = "/g/[groupId]/directory/person/[id]";
let saves = 0;

/**
 * The person's photo as a file on the phone, since the contact form takes only
 * a local file. Null when there is none or it can't be fetched: the contact is
 * still offered without it.
 */
async function downloadPhoto(stored: string | null, folder: Directory): Promise<string | undefined> {
  if (!stored) return undefined;
  try {
    const link = await photoLinks.request(stored);
    if (!link) return undefined;
    folder.create();
    const file = await File.downloadFileAsync(link, new File(folder, "photo.jpg"));
    return file.uri;
  } catch (error) {
    logWarn("Contact photo download failed", error, { route: ROUTE });
    return undefined;
  }
}

/**
 * Opens the phone's new-contact form filled in with this person; the member saves it there. The system
 * form runs outside the app and needs no Contacts access, so a member who turned access off can still use it.
 */
export async function saveContact(person: DirectoryPerson, household: DirectoryHouseholdFull | null): Promise<void> {
  saves += 1;
  const folder = new Directory(Paths.cache, `contact-${Date.now()}-${saves}`);
  try {
    const image = await downloadPhoto(person.avatar_url, folder);
    await Contact.presentCreateForm(
      contactFromPerson(person, household, Platform.OS === "ios" ? "ios" : "android", image),
    );
  } catch (error) {
    logWarn("Save to contacts failed", error, { route: ROUTE });
    Alert.alert("Couldn’t open your contacts", "Try again.");
  } finally {
    try {
      if (folder.exists) folder.delete();
    } catch (error) {
      logWarn("Contact photo could not be removed", error, { route: ROUTE });
    }
  }
}
