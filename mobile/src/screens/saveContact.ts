import { Contact } from "expo-contacts";
import { Alert } from "react-native";

import type { DirectoryPerson } from "@/data/types";
import { logWarn } from "@/log";

import { contactFromPerson } from "./contactFromPerson";

/**
 * Opens the phone's new-contact form filled in with this person; the member saves it there. The system
 * form runs outside the app and needs no Contacts access, so a member who turned access off can still use it.
 */
export async function saveContact(person: DirectoryPerson): Promise<void> {
  try {
    await Contact.presentCreateForm(contactFromPerson(person));
  } catch (error) {
    logWarn("Save to contacts failed", error, { route: "/g/[groupId]/directory/person/[id]" });
    Alert.alert("Couldn’t open your contacts", "Try again.");
  }
}
