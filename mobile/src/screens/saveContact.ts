import { Contact } from "expo-contacts";
import { Directory, File, Paths } from "expo-file-system";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { Platform } from "react-native";

import { IPHONE_CONTACT_NOTE } from "@/config";
import { photoLinks } from "@/data/photoLinks";
import type { DirectoryHouseholdFull, DirectoryPerson } from "@/data/types";
import { logWarn } from "@/log";
import { churchDay } from "@/shared/contactDetails";
import { alertWords } from "@/ui/alertWords";

import { showDialog } from "./churchAdmin/dialog";
import { contactFromPerson } from "./contactFromPerson";

const ROUTE = "/g/[groupId]/directory/person/[id]";

// Android hands the form its fields in one intent, which has a size limit, so the photo goes small.
const PHOTO_EDGE = 256;

/** Where the person is seen: their household as the entry shows it, and the names for the contact's notes. */
export interface ContactContext {
  household: DirectoryHouseholdFull | null;
  /** The group whose directory the contact is saved from; null outside one. */
  groupName: string | null;
  churchName: string;
  timeZone: string;
  /** The directory's people, for the gender of each household member the contact names. */
  people?: Pick<DirectoryPerson, "id" | "gender">[];
}

let saves = 0;

/** The person's photo as a small local JPEG in `folder`; null when they have none or it can't be read. */
async function contactPhoto(stored: string | null, folder: Directory): Promise<string | null> {
  if (!stored) return null;
  try {
    const link = await photoLinks.request(stored);
    if (!link) return null;
    folder.create();
    const source = /^https?:/.test(link) ? (await File.downloadFileAsync(link, folder)).uri : link;
    const context = ImageManipulator.manipulate(source);
    context.resize({ width: PHOTO_EDGE });
    const image = await context.renderAsync();
    const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.8 });
    return saved.uri;
  } catch (error) {
    logWarn("Contact photo could not be prepared", error, { route: ROUTE, step: "photo" });
    return null;
  }
}

/**
 * Opens the phone's new-contact form filled in with this person; the member saves it there. The system
 * form runs outside the app and needs no Contacts access, so a member who turned access off can still use it.
 * Without the photo the form still opens.
 */
export async function saveContact(person: DirectoryPerson, context: ContactContext): Promise<void> {
  saves += 1;
  const folder = new Directory(Paths.cache, `contact-${Date.now()}-${saves}`);
  let image: string | null = null;
  try {
    image = await contactPhoto(person.avatar_url, folder);
    await Contact.presentCreateForm(
      contactFromPerson(person, {
        household: context.household,
        source: {
          savedOn: churchDay(new Date(), context.timeZone),
          groupName: context.groupName,
          churchName: context.churchName,
        },
        image,
        platform: Platform.OS === "ios" ? "ios" : "android",
        people: context.people,
        iphoneNote: IPHONE_CONTACT_NOTE,
      }),
    );
  } catch (error) {
    logWarn("Save to contacts failed", error, { route: ROUTE });
    showDialog(...alertWords("Couldn’t open your contacts", "Try again.", "two42"));
  } finally {
    removeQuietly(() => {
      if (folder.exists) folder.delete();
    });
    // The manipulator writes its JPEG to a cache folder of its own.
    removeQuietly(() => {
      const photo = image ? new File(image) : null;
      if (photo?.exists) photo.delete();
    });
  }
}

function removeQuietly(remove: () => void) {
  try {
    remove();
  } catch (error) {
    logWarn("Contact photo could not be removed", error, { route: ROUTE, step: "photo" });
  }
}
