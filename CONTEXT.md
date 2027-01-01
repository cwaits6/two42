# two42

Software for the people in a church's groups: who's in them, what's coming up, who's serving, and what to pray for. These are the words the product uses with its people — copy, docs, and tickets use them and avoid the alternatives listed.

## Language

### Places and people

**Church**:
The community that runs a two42 space and contains its groups. In copy, use the church's own name; fall back to "your church" when the name isn't known.
_Avoid_: organization, org, tenant (outside the platform operator's screens and engineering docs)

**Group**:
A recurring gathering of people within a church — a Sunday school class, connection group, small group, or anything similar. The church names each group; the product always calls the kind of thing a "group".
_Avoid_: class, small group, ministry, team

**Member**:
A person who belongs to a group.
_Avoid_: user, person (in copy), attendee (an attendee is anyone going to an event, member or not). A count of the people on a team, a prayer team or a Supper club table says "people" ("12 people", "1 person"), since "members" would mean the group's.

**Guest**:
A person who is not a member of the group yet: someone new to the church, or someone who came to an event through its link or QR code. A guest who signs in is pending until the church approves them.
_Avoid_: visitor, newcomer, first-timer

**Household**:
The people who live together and are listed together in the directory. A surname may label one ("The Okafor family"), but the thing is always a household.
_Avoid_: family (as the name of the thing)

**Family link**:
Two people in different households shown as parent and child on each other's directory entries, once one asked and the other accepted. On screens the section is "Family" and the action is "Add family". It is apart from the household: it puts nobody in one and lets neither person edit the other.
_Avoid_: relative, extended family, household (for people who live apart)

### Roles

**Leader**:
A member who runs a group: approves requests to join it, publishes its content, and manages its teams. Say "group leader" only where "leader" alone is ambiguous. A group can have several leaders, each with the same rights. "Co-leader" is a role shortcut that gives a member every permission; it does not make them a leader.
_Avoid_: group admin, organizer, host, teacher. A host runs one event or one supper; see **Host**.

**Permission**:
One part of a leader's job in one group (Manage members, Manage calendar, Manage announcements, Manage lessons, Manage teams, Manage Supper club, Moderate prayer, Manage giving) that a leader gives a member. A leader holds every permission. A role shortcut such as Event planner or Treasurer only ticks permissions; nothing stores a role.
_Avoid_: ability, capability, privilege, stored role

**Prayer team**:
The one team in a group that a leader picks to receive requests shared with the prayer team. Only the poster and the team's members read those requests; leaders who aren't on the team do not. It has no fixed name: it is whichever team the leader picks.
_Avoid_: prayer warriors

**Church admin**:
A person who manages the church's whole two42 space — its people, households, groups, and settings.
_Avoid_: org admin, admin (alone, in member-facing copy), group admin

**Team lead**:
A member who leads one serving team within a group.
_Avoid_: team leader, captain

**Pending**:
A person who has signed in but whom the church has not approved yet, or whom a church admin has moved back to pending. A pending person sees only their own profile and their own requests; someone moved back keeps their groups and teams, which return when they are approved again.
_Avoid_: unapproved. A guest who signs in is pending; say pending for that state.

**Operator**:
A person on the two42 team who sets up churches and keeps the platform running. Being an operator grants nothing inside a church.
_Avoid_: platform admin, superuser (in copy)

### Life of a group

**Event**:
Anything on a group's calendar, including the group's own regular meetings. The calendar is where events appear, never the thing itself.
_Avoid_: meeting, gathering, calendar item, session, occurrence (in copy)

**Cancelled event**:
An event, or one date of a repeating event, that a host said is off before it started. It stays on the calendar marked Cancelled and keeps its answers, and a host can restore it until it starts. A deleted event is gone; a cancelled one is not.
_Avoid_: called off, postponed, deleted (for a cancelled event)

**Attendee**:
A person going to a date of an event: a member, someone in a member's household, or a guest. On member screens say "Who's coming" and "Going"; use attendee where a noun is needed, such as in host tools and docs.
_Avoid_: guest (for everyone at an event), participant, RSVP (as a person)

**Spot**:
Room for one attendee on a date of an event with a limit. A person going takes one, and so does each of the others coming with them. An answer that doesn't fit stands on the date's waiting list.
_Avoid_: place, seat, capacity, ticket

**Invitation**:
The one message that tells a member about a new event, sent when the person adding it leaves "Tell the group" on. It goes as a push, and by email only to someone it can't reach on a phone. Each member gets it once for an event, and a repeating event sends one for the whole event. It is not an answer, and it is not an invite link, which is how a person joins a group or household.
_Avoid_: invite (for this message), announcement, new-event notice

**Event reminder**:
The message sent before a date of an event to the members who answered Going or Maybe for that date. It goes as a push, and by email only to someone it can't reach on a phone. An answer is for one date, or for every date of a repeating event: an every-date answer counts for each date still to come that has no answer of its own. The event chooses how far ahead it goes, the group sets the default or turns them off, and each person can stop getting them.
_Avoid_: notification, alert, event email

**Request to answer**:
The message that asks a member who hasn't answered for a date, "Are you going?". It goes for events that happen once or repeat less often than weekly, on the same choice as the event reminder, counted back from the reply-by date when there is one. A person without an account can't be asked, so their household is told.
_Avoid_: nudge, invitation, second reminder

**Team**:
A set of members within a group who take turns serving at its events.
_Avoid_: ministry, serving role, group

**Serving**:
Taking a turn on a team for a specific event date.
_Avoid_: volunteering, signup, shift

**Lesson**:
A teaching given to a group, with its notes and any recording. Lessons may belong to a series.
_Avoid_: lecture, class, sermon, talk

**Series**:
An ordered set of lessons under one title and teacher.
_Avoid_: course, unit

**Teacher**:
The person who gives a lesson or series.
_Avoid_: speaker, lecturer

**Fund**:
A named way for members to give money to a person or cause in the group. A fund goes to someone, named on the fund as "Goes to {name}".
_Avoid_: collection, donation page; steward and co-collector (for the person it goes to)

### Messages

**Messages**:
Where members write to each other in the phone app: direct messages, chats, group chats, team chats and event chats. Also the church setting that turns all of it on.
_Avoid_: messaging, inbox, DMs (as the name of the place)

**Direct message**:
A conversation between two members. There is one per pair.
_Avoid_: DM, private message, private chat, one-on-one

**Chat**:
A conversation a member started with the people they chose. A group's own conversation is its **group chat** and a team's is its **team chat**; their people are the group's or team's current members. An event's is its **event chat**; its people are the event's hosts and everyone whose own answer is Going or Maybe, and it closes 7 days after the event. A chat a person started is "a chat", never "a group chat", because group means the church's groups.
_Avoid_: group chat (for a chat a person started), thread, channel, room

**End-to-end encrypted**:
Only the phones of the people in a conversation can read what is sent in it. two42's servers store and deliver it scrambled, and two42, the church and its church admins cannot read it. Say it of Messages only, as "end-to-end encrypted", and say what stays visible alongside it: who is in a conversation and when something was sent. A message someone reports is the exception: their phone sends a readable copy with the report.
_Avoid_: encrypted (alone, which every connection is), secure, private, E2EE (in copy), audited, independently reviewed

### Supper club

**Supper club**:
A group's suppers in members' homes, run as rotations.
_Avoid_: dinner club, dinner ministry

**Rotation**:
One run of a Supper club, with a start, an end, a format and its tables. Its title is filled in from its dates, such as "Fall 2026" or "Sep – Dec 2026", and the leader can change it.
_Avoid_: season, round, term, session

**Table**:
The parties who eat together, at one host's home. Nothing inside a Supper club is called a group: "group" is the level under the church.
_Avoid_: group, supper group, dinner group, pod, circle

**Supper**:
One date of one table.
_Avoid_: dinner, event, meeting, night (in copy)

**Host**:
For an event, anyone who can manage it: the group's leaders, members with Manage calendar, the person who made it and its co-hosts. They edit, cancel and restore it and see every answer. A co-host can't delete it. The person who made an event can choose not to show under "Hosted by", and is still its host. For a supper, the member whose home a table meets at. Hosting gives no rights beyond that event or supper; a host is not a leader.

**Party**:
One or two members who sign up together and are always seated together. Each person replies to each supper on their own.
_Avoid_: couple (as the name of the thing), unit, family

### Church admin pages

**Usage**:
How often each page of the church's space was opened, and how often one showed an error, counted per day for the whole church. It records the kind of page only, never who opened it or its address. Counts under 5 show as "fewer than 5".
_Avoid_: analytics, tracking, stats, visits

### Actions

**Add**:
Put something new into an existing list ("Add event", "Add fund").
_Avoid_: Create, New, "+ Add"

**Delete**:
Destroy something permanently, including a person's account.
_Avoid_: Remove (for things or accounts), Archive

**Cancel**:
Say that an event, or one of its dates, is off, before it starts ("Cancel event", "Cancel this date"). It can be restored.
_Avoid_: Delete (for an event people should see is off), Call off

**Restore**:
Put a cancelled event or date back with the answers it had ("Restore event", "Restore this date").
_Avoid_: Undo, Uncancel, Reinstate

**Remove from my calendar**:
Take a cancelled event off one's own calendar, Home and subscribed calendars. Everyone else still sees it.
_Avoid_: Hide, Dismiss, Delete

**Remove**:
Take a person out of a group, team, or household. The person still exists.
_Avoid_: Delete (for taking a person out of a group, team, or household), Kick

**Revoke**:
Make an invite link stop working.

**Retire**:
Stop a fund from taking gifts while keeping its history.
_Avoid_: Archive, Close

**Needs a recipient**:
A fund whose recipient left the group with nobody to take over. It stays saved with its payment methods and takes no gifts until a leader chooses who receives it and confirms it.
_Avoid_: Orphaned, Unassigned

**Needs review**:
A fund that has a recipient but takes no gifts until a leader confirms it, because its payment methods may still pay the person who left.
_Avoid_: Pending (a person's state), Paused (in copy)

**Confirm**:
What a leader does to put a fund in "Needs a recipient" or "Needs review" back: check its recipient and payment methods. A fund that was retired stays retired.
_Avoid_: Approve (a person's or request's state)

**Decline**:
Turn down a request to join.
_Avoid_: Deny, Reject

**Sign in** / **Sign out**:
Start or end a session.
_Avoid_: Log in, Login, Log out
