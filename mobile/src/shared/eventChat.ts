// Copied from lib/events/chat.ts in the web app; keep the two in step.
export const EVENT_CHAT_LABEL = "Chat for this event";
export const EVENT_CHAT_HELP =
  "Gives the hosts and everyone who answers Going or Maybe a chat in the two42 app. It closes 7 days after the event.";
export const EVENT_CHAT_OFF_HELP =
  "Turning it off hides the chat and stops new messages; the messages already sent are kept and show again when you turn it back on.";
export const EVENT_CHAT_NEEDS_NAMES = "Turn on “Let the group see who's coming” to use the chat.";

/** What else on an event's form decides whether it can have a chat. */
export interface EventChatForm {
  /** The church has Messages on. */
  messagesOn: boolean;
  /** "Ask for RSVPs" is on. */
  asks: boolean;
  repeats: boolean;
  /** The form saves one date of a repeating event, which has no chat. */
  oneDate: boolean;
  /** "Let the group see who's coming" is on. */
  showsNames: boolean;
}

export const chatShown = ({ messagesOn, asks, repeats, oneDate }: EventChatForm): boolean =>
  messagesOn && asks && !repeats && !oneDate;

/**
 * What a save writes. While the setting can't be used, a choice left on is not
 * written, so the one saved before is still there when it can be again. Off is
 * written even then: a host who turns the chat off and then hides names meant it.
 */
export function chatColumn(on: boolean, form: EventChatForm): { chat_enabled?: boolean } {
  const written = on ? chatShown(form) && form.showsNames : form.messagesOn && !form.repeats && !form.oneDate;
  return written ? { chat_enabled: on } : {};
}
