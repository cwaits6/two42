import { GITHUB_URL } from "@/components/landing/sections";
import { DOWNLOAD_COVERS, DOWNLOAD_LEAVES_OUT } from "@/lib/account/deletionCopy";
import {
  EXPIRED_RETENTION_DAYS,
  FEEDBACK_RETENTION_MONTHS,
  PRAYER_RETENTION_MONTHS,
  REMINDER_RETENTION_DAYS,
  USAGE_RETENTION_MONTHS,
} from "@/supabase/functions/_shared/retention";
import type { LegalDocument } from "./document";

// Every sentence here must be true of the code on main. Before editing, read
// docs/legal/README.md: it lists what to re-check when a feature changes.

function listOr(values: readonly number[]): string {
  return values.length < 2 ? values.join("") : `${values.slice(0, -1).join(", ")} or ${values[values.length - 1]}`;
}

export const PRIVACY_EMAIL = "privacy@two42.io";

/** Every outside service that receives data from the hosted service. */
export const PROCESSORS: readonly { name: string; does: string }[] = [
  { name: "Supabase", does: "Stores the database and photos, handles sign-in, runs the nightly jobs, and sends password reset and email change emails." },
  {
    name: "Vercel",
    does: "Hosts the app, and keeps the keys that open prayer requests.",
  },
  {
    name: "Grafana",
    does: "Receives traces of the app's server work to find problems. They never hold what you entered or your IP address.",
  },
  { name: "Resend", does: "Sends two42's email, so it receives each recipient's address and the email's content." },
  {
    name: "Expo",
    does: "Delivers the phone app's notifications to Apple or Google, which pass them to your phone, so it receives each notification and the phone's notification address.",
  },
  {
    name: "Google Maps",
    does: "Shows event maps and suggests addresses. On the website and in the phone app, what you type in an event's Location and the location of an event you open go through two42's server to Google, without your name, your account, the event, the group or the church.",
  },
  { name: "YouTube", does: "Shows the thumbnail for a lesson's video. It loads in your browser." },
];

export const PRIVACY: LegalDocument = {
  title: "Privacy policy",
  summary: "How two42 handles the information a church and its members put into it.",
  lastUpdated: "2026-12-30",
  sections: [
    {
      heading: "What this policy covers",
      blocks: [
        "This policy covers the hosted service at two42.io: the website, the app and the emails it sends.",
        `two42 is [open source](${GITHUB_URL}). A church that runs its own copy of the software is responsible for that copy and its own policies; this policy does not cover it.`,
        "two42 is offered in the United States and is not directed at people outside it.",
        `Questions about this policy, and requests for a copy or removal of your data, go to [${PRIVACY_EMAIL}](mailto:${PRIVACY_EMAIL}).`,
      ],
    },
    {
      heading: "Who decides what is shared",
      blocks: [
        "Each church decides who joins its two42 space and what is shared there, and confirms it has permission to add the people it adds. A church admin answers its members' requests about their data first.",
        "two42 runs the service and is responsible for keeping it secure. two42 does not sell data and shows no ads.",
      ],
    },
    {
      heading: "What two42 stores",
      blocks: [
        "two42 stores what a church and its members enter so the app can show it back to them:",
        [
          "Your sign-in: your email address and password (stored only as a secure hash by Supabase), and the IP address and browser of each signed-in session.",
          "Each passkey you add to sign in with: its public part, a name such as the password app that keeps it, when you added it and when you last used it. The rest of the passkey stays in your password app, and your Face ID or fingerprint never leaves your device. two42 emails you each time a passkey is added to your account, and keeps when it first offered you one, so it asks only once.",
          "Your profile: name, preferred name, how to say your name, photo, birthday, anniversary, phone numbers, address, occupation, and a work email, a website and social profiles if you add them, and anything else you add. Leave out anything you don't want stored. A church admin, or whoever manages your household, can also add or change these details.",
          "Your household: the people listed in it, including children without their own account. A parent or a church admin chooses what to enter about a child; a child no one adds is not stored in the household, only kept as a suggestion if your church turns on suggesting children, as described below.",
          "Your family links: which parents and children in other households you and they agreed to show as family, or a church admin added, the requests you sent and got, and which of those you declined.",
          "Your groups and teams, your role in each, any labels a leader gives you in a group, your RSVPs and your serving turns.",
          "For each group you are in, your Member since: the month and year you started coming, with the day if one is entered, and who set or cleared it last. two42 fills in the day you join a group. You or one of the group's leaders can change it or clear it, and it is deleted when you leave the group.",
          "When your account was made, which two42 sets and no one can change.",
          "With an RSVP, if you give them: a note to the event's hosts, your food needs and your answers to the hosts' questions, and how many others come with your household, how many need childcare and what those others chose. Someone in your household can enter your food needs and choices for you.",
          "Messages a host sends about an event, and who each one was sent to.",
          "Which cancelled events you remove from your calendar, and when.",
          "Notes a host writes when they change, cancel or restore an event.",
          "A note a leader or team lead sends with a team's open dates.",
          "What is added to a team's page: its About, links and PDFs. Everyone in the group can read them. They stay until someone who can edit the page deletes them or the team is deleted.",
          "If you sign up for a group's Supper club: who you signed up with, whether you can host and how many seats, the address for the suppers you host, pets, notes on getting in, whether kids are welcome, dates you can't host, your allergies and food needs, your table, what you're asked to bring, and your Going or Not going for each supper. You can turn off Supper club notices in Settings.",
          "Prayer requests you post, by name or anonymous, the requests you say you are praying for, and comments you add to a request. The text of a request or a comment is stored encrypted. An anonymous request, or a comment with your name hidden, stores no author, only a code the app uses to recognize it as yours.",
          "Comments you add to an announcement and the emoji you react to it with. These are stored as written, not encrypted.",
          "If your church turns on Messages, which is in the phone app: which conversations you are in, where you have read up to and whether you muted each, the people you blocked, and each phone you use Messages on with its public encryption keys and, if you signed out there, when. Everything sent in a conversation is stored end-to-end encrypted with OpenMLS: text, photos, reactions, edits, who was mentioned, and a chat's name are scrambled on the sender's phone and only the phones of the people in the conversation can open them. Alongside each one two42 stores which phone sent it, when, and its size. If you report a message, your phone sends a readable copy of it with your report, along with its photos, up to five earlier messages from the same conversation and any note you add, and those are stored as written.",
          "If you turn on Messages backup in the iPhone app: one backup of the messages your phone can open, locked on your phone with your Messages key before it is sent. Your key is on your phone and wherever you choose to keep it. For each passkey that opens your backup, two42 also keeps a copy of your Messages key, locked on your phone with a secret only that passkey gives. The app never sends two42 that secret or your unlocked key, and two42 can't open a copy without one of them. two42 keeps the locked backup, when it was last updated, and, for one hour, the time of each try at restoring it, so it can allow only five tries an hour.",
          "If you use the phone app with notifications allowed: each phone's notification address, whether it is an iPhone or an Android phone, its switch for message notifications, when the phone last used the app, and which sign-in it belongs to, so a notification never carries a message to a phone that is signed out.",
          "Which notices you want by push and by email.",
          "What leaders and hosts add for a group: events, with their cover photos and the descriptions of those photos, announcements, lessons, the group's about page, and funds with their payment handles, such as a Venmo or PayPal name. two42 does not process payments; a gift happens in the payment app.",
          "Requests to join the church, a group or a team, invitations, and feedback you send.",
          "If your church connects the software it keeps its records in, such as Rock RMS: which person in your church's records is you, once a church admin confirms it, and the key the church uses to reach its records, stored encrypted. To suggest a match, two42 reads names, email addresses and birthdays from your church's records and keeps none of them. two42 writes to your church's records only as described next.",
          "If your church turns on sending new people to its records, and you tick Share my details with your church's office when you set up your account or your profile, two42 sends your first and last name, sign-in email and phone (your mobile, or your home phone if you have no mobile) to your church's records once, for the church office to review. It sends nothing else and nothing about your household, and it sends nothing if you leave the box unticked or you are already linked to your church's records. two42 keeps whether and when it sent them, and never changes anything already in your church's records. What happens next is up to your church.",
          "If your church admin chooses to copy details from those records, two42 copies the ones they pick into your profile: your name, preferred name, title, suffix, gender, mobile and work phone, birthday, your household's anniversary, your photo, and a child's grade. It copies them once you are linked, again every night for people whose records changed, and whenever a church admin asks it to. It keeps which details came from your church's records and your church's last value for each, so you can go back to it. It never copies an email address, a phone number marked unlisted, whether you can receive texts, your connection status or your church's own fields, and it never changes your sign-in email. A detail you change or clear is yours from then on, apart from your name, title, suffix, gender or a child's grade when your church locks them. When you are unlinked, or your church disconnects, what was copied stays in your profile and you can change it.",
          "If your church connects its records, two42 also reads how they group people into families: who is in each family, whether each is an adult or a child, whether a couple is married, the family's home address and its adults' listed home phones. From that it suggests households for a church admin to confirm; no household changes until they do, and two42 keeps the suggestions and which household is linked to which family. Once a household is confirmed, two42 copies the family's address and home phone into the household, if your church admin chooses to, and keeps where they came from and your church's last value. Either adult in the household can change or clear them, and a clear stays.",
          "If your church admin turns on suggesting children, two42 also reads, for the children in a confirmed household's family, their first and last name, birthday month and day, grade and photo, never their birth year, and keeps them as suggestions for the household's primary and spouse. Adding a child stores those details in the household, with no birth year, and their photo once the next refresh fetches it. Adding or dismissing a child keeps only that the household decided, so the child isn't suggested again. Turning it off removes every suggestion not yet added.",
          "If your church admin chooses to show details live from those records instead of copying them, two42 keeps only your name, phones, gender and photo from them, alongside your sign-in email. Your birthday, your household's address and anniversary, and the birthday and grade of a child added from a suggestion whose household hasn't set them are read from your church's records each time someone opens the directory, only for the people that person can already see, and are never stored in two42 or kept on its servers. Suggested children then carry only their names and photo. Switching to live removes every one of those details two42 copied earlier that you hadn't changed. A child already added keeps the birthday and grade they were added with, as household details the household can change. You can hide your birthday, or, as your household's primary or spouse, its address or anniversary, from your own directory entry; two42 keeps only that you hid it.",
          "Private calendar links, if you make them: one for your events, and one for your Supper club suppers. Anyone with a link can see what it shows, including the address of each supper on the Supper club link, so keep them to yourself.",
        ],
        "Your browser keeps a sign-in cookie, a cookie for the last group you opened, and your display choices. two42 sets no advertising or tracking cookies.",
        "Each church keeps usage counts for its church admins: how often each kind of page on the website was opened, and how often one showed an error, per day. They record the kind of page only, never who opened it. The phone app adds nothing to them, so they count nothing in Messages.",
        "two42's own error logs record what failed, the kind of page, and internal record numbers for what was involved. They never record what you entered. The hosting services keep their own request logs, which can include the addresses requested.",
      ],
    },
    {
      heading: "Who can see it",
      blocks: [
        "Each church's data is kept separate from every other church's. People in one church cannot see another church's data.",
        [
          "The directory shows what each person entered, except a birth year. The year goes into a phone contact someone saves from the directory, and church admins see it in the member list they download. A church admin chooses whether members see everyone in the church or only people they share a group with.",
          "You can hide your details from the directory. People who share a group with you still see your name and photo, and that you are in the group. Your household still shows its name, address and home phone while someone else in it with an account is listed. When no one else is, the household leaves the directory too, with everyone listed in it.",
          "A family link shows on both people's entries, as Parent, Son, Daughter or Child, to people who can already see both of them in the directory. While either person hides their details, it shows only to the two of them, the hidden person's household and church admins. A request is seen only by the person who sent it, the person asked and church admins, and not by a person who blocked whoever sent it. two42 doesn't tell anyone that their request was declined.",
          "You can hide your email address from everyone but yourself and church admins, except when you send a message as an event's host. The people who get it by email can see your address.",
          "Your Member since in a group is seen by everyone in that group, in the group's own directory, as a month and a year. The month and year your account was made shows there as Joined two42, only to that group's leaders. The group's leaders also see who set or cleared your Member since last, when they can see that person's name. Being a church admin gives no extra access to either date. While you hide your details from the directory, no one else sees either date.",
          "Group content — events, announcements, lessons, prayer requests and funds — is seen by that group's members. A church admin sees every person and group in the church, including who is in each group, its teams and labels, and requests to join it. They don't see a group's events, announcements, lessons, prayer requests or funds unless they are in that group.",
          "A leader can make a group private, so members who aren't in it can't find it.",
          "A prayer request posted by name shows the author to group members who can see that person in the directory, and to church admins and the author's household who are in the group. An anonymous request shows no author in the app to anyone but the author: not to other members, leaders or church admins. A leader can edit or delete any prayer request in their group, without learning who wrote an anonymous one.",
          "A comment on a prayer request is seen by everyone who can see the request, or, if you choose, only by you and the person who posted the request. With your name hidden, a comment shows no name to anyone: not to other members, leaders or church admins. You, the person who posted the request, and the group's leaders can delete a comment.",
          "A comment on an announcement, and a reaction to one with your name beside it, is seen by everyone in the group who can see the announcement. You can edit or delete your own comment and take back your own reaction; the group's leaders, and members they let manage announcements, can delete a comment.",
          "A note you write with an RSVP, and a short answer to a host's question, is seen by you and the event's hosts. Your food needs and your choices are seen by you and the hosts, whoever in your household entered them. Members see each date's adult, kid and others totals when the event asks for head counts. How many others come with your household, and what they chose, is seen by your household and the hosts. Childcare totals are seen only by people who can manage the event. An event's hosts are the person who added it, its co-hosts, the group's leaders and members they let manage the calendar.",
          "A message a host sends about an event is seen by the people it is sent to and by that event's hosts. The people who get it by email can see the host's email address.",
          "A note a host writes when they change, cancel or restore an event is seen on the event's page by the people who were told about it.",
          "A note sent with a team's open dates is seen by the people on that team, its leads, the group's leaders and members they let manage teams.",
          "A request to join a team is seen by you and the people who can approve it: the group's leaders and, depending on the team, its leads and members they let manage teams.",
          "A Supper club sign-up is seen by the people in it, the group's leaders, and, once a leader publishes the tables, the people seated at the same table. The same goes for each person's Going or Not going for a supper.",
          "A host's address for the Supper club is seen by the host, the group's leaders, and the people seated at a table that host has a supper for, only once a leader publishes the tables. Allergies and food needs are seen by the people who signed up together, the group's leaders, and the host of each supper they are seated at. Being a church admin gives no extra access to the Supper club.",
          "Which of your details came from your church's records, and your church's value for each, is seen by you, church admins, and the household's primary or spouse, who can edit your profile. Everyone in your household sees where the household's anniversary, address and home phone came from. Children suggested from your church's records are seen only by the household's primary and spouse, and by no one while your church has suggesting children turned off. The household suggestions are seen only by church admins.",
          "What is sent in Messages is read only by the people in the conversation. A group's chat and a team's chat are read by the group's or team's current members, and leaving ends that at once. An event's chat is read by the event's hosts and by the group's members whose own answer is Going or Maybe, and leaving the group or changing that answer ends it at once for anyone who isn't a host. Being a church admin or a leader gives no access to a conversation you are not in. A message someone reports is the exception: the readable copies their phone sent, of that message, its photos and up to five earlier messages, are seen by church admins and, for a message in a group's chat, by that group's leaders. The person who reported it sees their report but not the photo copies. A church admin can remove a reported message, which hides it from everyone in the conversation. The people you blocked are seen only by you.",
          "Email reminders and team messages go only to the people they are for.",
        ],
      ],
    },
    {
      heading: "What two42 can see",
      blocks: [
        "two42 has administrator access to the database. Prayer request and comment text is encrypted, and the keys are kept in the hosting settings, apart from the database, so a copy of the database alone shows no request or comment text and no anonymous author. two42 holds those keys, so it can still open a request or comment and work out who wrote an anonymous one. That access is used only to keep the service running, fix a problem, answer a request you make, or comply with the law.",
        "Messages are different: two42 holds no key that opens them, and neither does your church. two42 can see who is in each conversation, which phone sent something and when, how big it is, where each person has read up to, which messages a church admin removed, and the readable copies sent with a report: the reported message, its photos and up to five earlier messages. Apart from those copies, it cannot see what a message says, a photo, a reaction, who was mentioned or what a chat is called.",
        "The same goes for a Messages backup: two42 holds no key that opens it, and cannot recover a lost passkey or a lost Messages key. Without your passkey or your key, the backup can't be opened by anyone.",
        "Events, answers and messages from hosts are not end-to-end encrypted, because two42 shows them on the web and sends them by email. We don't read them as part of running two42. Someone would open them only to fix a problem, answer a request you make, or comply with the law.",
        "two42 discloses data to authorities only when the law requires it.",
      ],
    },
    {
      heading: "Services that handle your data",
      blocks: [
        PROCESSORS.map((p) => `${p.name}: ${p.does}`),
        "A notification for a message carries only its locked copy and which conversation it is in; your phone opens it and shows the text, or \"New message\" when it can't. Other notifications carry what they are about: an event's title, time and place, and the first name of anyone in your household who hasn't answered; a new event's title, time and place, and the first name of anyone in your household who is invited too; the start of a message a host sends about an event, with the host's name, the event's title and the first name of anyone in your household it is for; a change to an event, with the event's title, time and place, a host's note, and the first name of anyone in your household it is for; a team's name and the date you serve or the dates still open, with the start of a leader's note, or a supper's rotation, date and host's name; a team's name with the name of someone who asked to join it, or the answer to your request; the name of someone who added you as family or accepted your family request; or an announcement's title, with its group's name or that someone commented on it. If you host an event, a notification about an answer carries the person's name, their answer, and the event's title and date; a daily one carries the event's title and how many people gave each answer, or, for more than one event, one event's title and how many others there are. You can turn notifications off in the app or in your phone's settings.",
        "The services your browser connects to see your IP address and browser details with each request, and keep their own logs for periods they set.",
        "Some links take you to other services by your choice: adding an event to your own calendar, opening a map or a meeting link, or giving through a payment app. What happens there is covered by that service's policy.",
      ],
    },
    {
      heading: "How long it is kept",
      blocks: [
        "What you and your church enter is kept while your account and your church use two42. For each active church, a nightly job deletes:",
        [
          `Prayer requests older than ${listOr(PRAYER_RETENTION_MONTHS)} months, if a church admin turns that on for the church. It is off unless they do.`,
          `Feedback older than ${FEEDBACK_RETENTION_MONTHS} months.`,
          `Declined requests to join the church, ${EXPIRED_RETENTION_DAYS} days after they were declined.`,
          `Sign-up links never used, household invitations never accepted, and group invite links revoked or expired, ${EXPIRED_RETENTION_DAYS} days later.`,
          `Records of which reminders were sent, after ${REMINDER_RETENTION_DAYS} days.`,
          `What the hosts of an event were told about answers to it, ${REMINDER_RETENTION_DAYS} days after the date answered. For an answer to every date, that is ${REMINDER_RETENTION_DAYS} days after the event's last date; if the event has no end, it is kept until the event is deleted.`,
          `Usage counts older than ${USAGE_RETENTION_MONTHS} months.`,
        ],
        "Messages are kept on two42's servers, still encrypted, and no nightly job deletes them. Their server copies are deleted only with the chat they belong to: a group's chat or a team's chat is deleted with its group or team, an event's chat is deleted with its event or group, and every conversation is deleted with its church. Deleting a message in the app takes it off the phones in the conversation, but its scrambled copy stays on the servers. A report about a message in an event's chat, with its readable copies and photos, stays for church admins after the chat is deleted, until the church is deleted. On your phone, messages stay until you leave the chat or delete your account. When you sign out, they stay on the phone, locked with a key that only the phone holds and that opens with Face ID, Touch ID or the phone's passcode after you sign in again. After 90 days they can't be opened. If you choose to delete them as you sign out, or the phone has no passcode, they are deleted from the phone instead. Because only the phone holds the key, the phone app deletes them the next time it runs there: after the 90 days, or after your account is deleted somewhere else. If you signed out yourself, two42 also removes the phone from your conversations after 90 days.",
        "A Messages backup is kept until you turn backup off on a phone that keeps it up to date, which deletes it, or make a new Messages key or a new backup, which replaces it, or until your account is deleted. The public part of a passkey is kept until you delete the passkey or your account is deleted, even if you turn backup off or use a key instead. Deleting a passkey leaves your backup and what opens it as they were.",
        "Backups kept by the database host may hold deleted data until they expire.",
      ],
    },
    {
      heading: "Your copy and your account",
      blocks: [
        `In Settings, under Your data, you can download a copy of your data. ${DOWNLOAD_COVERS} ${DOWNLOAD_LEAVES_OUT}`,
        "In the iPhone app, Settings, Messages, Export my messages writes the conversations your phone can open to a file you share where you choose. Your phone opens them itself; the file is never sent to two42.",
        "You can delete your own prayer requests and comments, and your comments on and reactions to announcements, at any time. You can change anything in your profile, and remove anything except your name and email address.",
        "You can delete your account from the same place, and a church admin can delete an account in their church. Deleting an account:",
        [
          "Removes the profile, photo, sign-in, group and team memberships, RSVPs and the notes, food needs and answers given with them, serving turns, calendar links, Supper club replies, prayer requests and comments, including anonymous ones, and comments on and reactions to announcements.",
          "Removes the person from their Supper club sign-ups. A sign-up with no one else in it goes, with its address and food notes.",
          "Removes the person's family links and requests, so they no longer show on their parents' or children's entries.",
          "Removes the household and the people listed in it, when no one else is left in it.",
          "Removes, in Messages, the photos the person sent, the photos and earlier messages sent with reports they made, their phones' encryption keys, their Messages backup and the public part of their passkeys, their place in each direct message and chat, and their list of people they blocked.",
          "Removes the notification address of each phone the person used the app on.",
          "Keeps announcements, events and lessons the person added, without their name, and feedback without a name.",
          "Keeps messages the person sent about events, without their name. Emails already sent, or waiting for the daily email limit, keep the sender's name and address.",
          "Removes the record of which messages about events were sent to the person.",
          "Keeps notes the person sent when they changed, cancelled or restored an event, without their name.",
          "Keeps notes the person sent with a team's open dates, without their name.",
          "Keeps what the person added to a team's page: its About, links and PDFs.",
          "Keeps the messages the person sent, still encrypted and with no sender, for the people in those conversations, and the copy of any of their messages someone reported or sent with a report.",
          "Keeps serving dates shared with someone else, with that person.",
          "Keeps a Supper club sign-up shared with someone else, with its address and food notes, with that person.",
          "Moves a fund the person receives to its second person, or to whoever a leader chooses. The fund is hidden from Give until a leader confirms it.",
        ],
        "A church needs at least one church admin, so the last one adds another before deleting their own account.",
        `For anything you can't do yourself, ask your church admin, or write to [${PRIVACY_EMAIL}](mailto:${PRIVACY_EMAIL}). A church admin can write there to ask for the church's data to be removed.`,
      ],
    },
    {
      heading: "Changes to this policy",
      blocks: [
        `When this policy changes, the date at the top changes too. Every change is public in [the two42 source](${GITHUB_URL}/commits/main/components/legal/privacy.ts).`,
        "The rules for using two42 are in the [Terms of service](/terms).",
      ],
    },
  ],
};
