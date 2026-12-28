# two42 iPhone app: navigation and native patterns

Where every area of the iPhone app lives, and the iOS patterns each screen uses. The brand, type, color and copy rules in [DESIGN.md](DESIGN.md) apply to the app too; this page covers what is specific to the app. Every ticket that adds a screen or an entry point follows it, and a change that moves an area updates it in the same PR.

Mockups of the navigation for a member, a leader and a church admin. They show where things are, not each screen's final design:

![A member: Home, the Group tab and the profile sheet](app-navigation/member.webp)
![A leader: Home with To do and +, the Group tab with Group settings, and the + menu](app-navigation/leader.webp)
![A church admin: church requests in To do, the same tabs, and Church admin in the profile sheet](app-navigation/church-admin.webp)

## Current iOS look

The app looks like it was made for the current iOS release, iOS 27, and stays that way: each new iOS release is checked against this section and it is updated. The app is built with the current Xcode, so the system's own tab bar, headers, toolbars, sheets and menus pick up Liquid Glass and the person's transparency setting by themselves. Keeping that look comes down to using those system parts and not covering them up:

- **Glass is for navigation only.** The tab bar, header buttons, toolbars, sheets and menus are glass. Content is not: cards and lists stay solid on Warm Paper. Never draw a custom tab bar, header or sheet, and never imitate glass with a blur.
- **Tab bar:** the floating system bar. It shrinks while the person scrolls down (`minimizeBehavior="onScrollDown"`) and content scrolls under it. No tab is marked prominent: none of the five is a single main action.
- **Headers:** the system's transparent header. Content scrolls under it with the system's scroll edge effect, and the title adapts its color. No screen sets a solid header background.
- **Header buttons** are toolbar items (`Stack.Toolbar.Button`, `Stack.Toolbar.Menu`), which iOS draws as glass buttons: the leader's **+**, and text buttons such as **Edit** and **Done**. The group chip and the profile photo are the only custom views in the header (`Stack.Toolbar.View`, with no shared glass background): a toolbar button takes a photo only in a bottom toolbar, and draws a header icon unclipped, so the photo is the app's own round `Avatar` in a 44-point target. `TabHeader` sets all of it for a tab's first screen.
- **Search** is the system search bar. Where a screen has a bottom toolbar it sits there (`Stack.Toolbar.SearchBarSlot`), within reach of the thumb.
- **Sheets** are system sheets. A short one, such as the group switcher, has a grabber and sizes to its content. The profile menu is a full-height system sheet (`presentation: "modal"`) with its own stack, because its pages scroll and push inside it.
- **iPad** shows the tabs as a sidebar in landscape (`preferredPlacement="sidebar"`).
- **App icon** is a layered icon made in Icon Composer, so it looks right in the light, dark, clear and tinted Home Screen styles.
- **Color:** Clay text (`colors.clayText`) tints the selected tab and the header buttons, with its own value in light and in dark. Clay itself is a fill color and is too light for a tab's small label on the glass. The glass takes its color from what is behind it, so a screen never colors the glass itself, and it switches between light and dark by itself.

## Before the tabs

Two kinds of people don't reach the tabs yet. Neither sees a tab bar, a group chip or a profile photo.

- **A member who hasn't set up their profile** gets first-time setup: one stack with a screen per step, **About you**, **Gender**, **Contact**, **Household** and **Work**, in the web's order and words. Each step's name is its stack title, the system back button goes back, and the primary button at the bottom is **Continue**, or **Finish setup** on the last step. Adding a person to the household opens a modal with **Cancel** and **Add**. Nothing else in the app opens until setup is finished, a notification's or a link's screen included; finishing opens Home.
- **A person waiting for approval** gets **Waiting for approval**, a short list with **My profile**, **Help** and **Sign out**. **My profile** pushes a read-only page of what is on their profile.

A birthday or anniversary is asked as month, day and an optional year, in three number fields: the native date picker can't leave the year out.

### Opened links

two42 links open the app when it is installed: universal links on the web app's one canonical host, listed in its `/.well-known/apple-app-site-association`. The Android app claims the same links, through that host's `/.well-known/assetlinks.json`, and opens them once that file lists the key that signed it. Three link screens sit on the root stack, outside the tabs, and open for anyone, signed in or not: **Set up your account** (`/setup-account`), **Group invite** (`/join/<token>`) and **Household invite** (`/join/family/<token>`). Each has the system header with that title, the web page's heading and words, and the web's own refusals; their forms post to the same web routes the web pages use. A link page opened on its own has no back button, so its way out is **Go to Home**, or **Already have an account?** with **Sign in** for someone signed out; signing in returns to the link page, which then shows the signed-in step.

An event link opens the event, and an announcement link opens Announcements, or the announcement when the link names one. Opened signed out, they wait for sign-in and first-time setup, then open. A serving email's link opens the team's page for a signed-in member who may see the team, after first-time setup for one still in it, and the web page for anyone else. A link to any other two42 page is not in that file, so it stays in Safari. One that reaches the app anyway and has no screen there opens that page in the in-app browser, never a missing screen.

## Tabs

With Messages on, the app has five tabs, in this order, the same for everyone:

| Tab | What it shows | Why it is a tab |
|---|---|---|
| **Home** | The chosen group, or **All groups** for a member of two or more | Where the app opens: what is new and what is next. |
| **Calendar** | The chosen group's events, or every group's for **All groups** | "When is the next one?" is the most common reason to open the app. |
| **Messages** | Every direct message and chat from all of the person's groups, and the chats of their groups and teams | Messages are read and answered through the day. |
| **Directory** | The chosen group's people, with **Show people from** for other groups, All my groups or Everyone | A phone number or address is looked up mid-week. |
| **Group** | Everything else about the chosen group: its pages and, for leaders, Group settings | One place for the group's less frequent pages, so they never crowd the tabs. |

Messages is off by default for a church. While it is off the Messages tab and the Directory's **Message** button are absent, and four tabs remain: Home, Calendar, Directory and Group. The Messages tab is in place from the first moment the tab bar shows, so no tab moves as the app opens, and goes away only once the app knows Messages is off. The phone remembers an "off" for the person signed in, so the tab can show once on the first start after sign-in and not on later starts. A read that fails leaves the tab as it was. Everything else that needs Messages waits for the church's setting: a Messages tab opened before it is known shows the loading state, and goes to Home if Messages turns out to be off. The one exception is a read that fails when the phone remembers no "off": Messages setup, the conversation list and **New message** then start without an answer.

A tab earns its place by being opened several times a week. Anything opened less often goes in the Group tab, the profile menu or the screen it belongs to.

- **No one rearranges the tabs.** iOS offers tab editing on iPhone only in iPad-style sidebars, and fixed places let help, docs and a person helping someone over the phone say "tap Calendar at the bottom". If usage counts show a tab is in the wrong place, the default changes for everyone. A church that never uses an area may later get a church setting that hides its tab; there is no per-person setting.
- **The tab is labelled Group, never the group's name.** A long name would be cut short, and a label that changes from group to group is harder to learn. The Group tab's page shows the group's name.
- **Icons** are SF Symbols, the filled variant when the tab is selected: `house`, `calendar`, `message`, `person.2` and `square.grid.2x2` for Group, the group's pages. `calendar` has no filled variant, so it is the same in both states.
- **Prayer's icon is praying hands without sparkles**, on its row in the Group tab. SF Symbols only has them with sparkles (`hands.sparkles`), but the sparkles are the symbol's second layer, so the row draws that symbol live with a clear second palette color (`Icon` in `mobile/src/ui/Icon.tsx`), at the same size and tint as the other rows.
- **The tab bar floats** and shrinks on scroll, as in Current iOS look above.

## Header

Each tab's first screen has the same header:

- **Left:** the group chip, the chosen group's initials and name, or All groups, with a down arrow. It sits at the left rather than the centre so a group's full name fits beside **+** and the photo. Tapping it opens the group switcher sheet. Switching changes every tab, the Group tab included.
- **Right, last:** the person's **profile photo**, or their initials. Tapping it opens the profile menu.
- **Right, before the photo:** a leader's **+** where the screen has something to add. Where there is more than one thing to add, **+** opens a menu.

Screens further into a tab have a title and a back button, and no group chip or photo.

**What each tab shows for All groups:** Home and Calendar show every group. Choosing All groups from the Calendar tab stays on Calendar; from any other tab it brings Home forward. Calendar's **Showing** row, under the view switch, has a button for each group that hides or shows its events, and **Show all** once any is hidden; the choice holds across Month, Week and List. A row names its group, and an event of another group opens inside the tab with that group's name on it, so the tabs keep the group they show. Messages lists every direct message and chat, and every group's and team's chat, whichever group is chosen, so it does not change when the group does. Directory has its own **Show people from**. The Group tab shows the last single group chosen, with that group's name at the top of the page, so the person always knows whose pages they are; switching to another group with the chip changes it.

## The Messages tab

Messages is end-to-end encrypted, in the phone apps only. two42 still sees who is in a conversation and when each message was sent, never what it says; [MESSAGES-ENCRYPTION.md](MESSAGES-ENCRYPTION.md) has how. What the screens do:

- **The list** is the tab's first screen, with the tab header and a **New message** button in it. A row is a direct message or a chat: the other person's photo and name, or the chat's name; the newest message as one line; when it was sent; and the number unread. A group's chat and a team's chat are rows too, with the chat's people icon: a group's is titled with the group's name and a team's "(team) · (group)", such as "Hospitality · Thursday Group". An event's chat is a row named "(event) · (group)". They are listed as soon as the person can read them, before anyone has written; a chat people made is listed once it has something. Unread is counted on the phone, since the server cannot tell a message from a reaction. The first open sets the phone up for Messages and shows the loading state until it has; nothing is asked.
- **New message** is a modal with **Cancel** and **Start** and the header's search bar. People are rows that check. One person starts a direct message; two or more show a **Chat name** field. A person's page in the Directory has **Message**, which opens the direct message with them, and a **…** header menu with **Block** or **Unblock**.
- **A conversation** is a pushed page titled with the person's or chat's name, with a button in the header for its details. The tab bar is hidden while a conversation is open, so the composer sits at the bottom of the screen. Its header is solid Warm Paper, not glass: the list is drawn upside down so it rests at its newest message, and the system's blur under a see-through header would cover all of it. Messages are bubbles, the person's own on the right in Clay; a chat, and a group's or team's chat, names each other sender at the start of a run, and keeps the name of someone who has since left. It opens at the first unread message under a **New messages** line, and loads older messages from the phone on reaching the top. A line marks each day, and a time shows after a 15-minute gap.
- **System lines** are small, centred and muted, never banners: "Messages are end-to-end encrypted" with a lock, once at the very top; "Messages before you joined aren't shown" under it on a phone that joined later; and "Messages will appear when (first name) is next in the app" for a conversation the phone has not been let into yet. A group's or team's chat differs in two: someone who joined after it had messages sees one line with the lock in place of the first two, "Messages before you joined aren’t shown. Chats are end-to-end encrypted."; and, since any member's phone can let a new one in, the third reads "Messages will appear when someone in this chat is next in the app".
- **Under the person's own message:** **Sending…**; **Waiting for (first name) to open Messages** while the other person's phone has not set up Messages; **Not sent. Tap to try again**, which sends once; **Edited**; and, in a direct message, **Seen** under the newest one the other person has read. In a group's or team's chat **Seen** sits under the person's latest message once the first other person has read it, and is a button: it opens a sheet titled **Seen by** with a row per reader, photo and name, and **Close**. Reading a later message counts, the person's own other phone doesn't, and sending again moves Seen to the new message to wait for its first reader. A chat people made shows no Seen. **Typing…** sits above the composer; a chat of any kind names who by first name.
- **The composer** stays above the keyboard and grows to a few lines. **@** opens the conversation's people above it; a mention shows in bold Clay text.
- **Press and hold** a message opens a sheet sized to its content: the shared reaction row (`src/ui/reactions/`), six emoji and **+**, and for the person's own message **Edit** and **Delete**. **Delete** confirms in a system alert. On someone else's message the sheet has **Report message** and **Block (first name)** or **Unblock (first name)**; each opens once the sheet has closed. A leader in their group's chat, and a team lead in their team's, also has **Remove message**, destructive, on anyone else's message; it confirms in a system alert, "Remove this message?" and "It is removed for everyone in the chat.", with **Cancel** and **Remove**. The message then reads "Removed by a leader" or "Removed by a team lead" where a sender's own delete reads "Message deleted", in the conversation and as the list's preview. Reactions in use sit under the bubble as chips that toggle.
- **Report message** is a modal with **Cancel** and **Send**: what goes to the church admins, the message and its photo count, **Earlier messages** as rows that check (up to five, none checked until chosen) and **Note (optional)**. It sends once, then a system alert says "Report sent" and closes it. The phone posts the web's report route and uploads a readable copy of each photo; a church admin reads it on the Reports page, on the web or in the app.
- **Block** confirms in a system alert; **Unblock** doesn't ask. In a direct message with someone the person blocked, a muted line and **Unblock** take the composer's place.
- **Details** is a pushed page: the "End-to-end encrypted" line with a lock, the people, with "Deleted member" for an account that is gone and **Blocked** under someone blocked (in a chat, a person's row opens an action sheet with **Block** or **Unblock**), **Mute** or **Unmute**, a **Safety** group with **Block (first name)** for a direct message and **Contact church admins**, which opens **Send feedback**, and for a chat **Leave chat**, destructive and confirmed in a system alert that says its messages are deleted from the phone. A group's or team's chat titles its people **Group members** or **Team members** and has no **Leave chat**: its people are the group's or the team's. An event's chat titles them **People in this chat**, shows no one's answer, and has no **Leave chat** either.
- **An event's chat** opens from **Event chat**, a row above **Hosted by** on the event's page that only people in the chat see. Every host has **Remove message**, and the message then reads "Removed by a host". Seven days after the event ends the chat is read-only: "This chat closed 7 days after the event. You can still read it." stands where the composer was, and the long-press sheet keeps only what still works.

The app listens for new messages only while it is in front, and catches up each time it returns there. That starts when the app starts, at sign-in and on each return to the front, without the Messages tab being opened, so the phone lets in people who joined a group or team and takes out those who left; a phone that never set Messages up does it there too. Opened messages are kept in one file per conversation under Application Support, left out of backups, deleted on leaving a chat and with the account, and locked on sign-out (see "Signed out" in [MESSAGES-ENCRYPTION.md](MESSAGES-ENCRYPTION.md)). While they are locked, every Messages page, **Messages backup** and **Export my messages** shows "Your messages are locked on this phone." with **Try again**. A group's or team's chat is deleted from the phone of someone no longer in the group or team, the next time their app is in front and the server confirms they are out; when that can't be read nothing is deleted, and a chat that is only switched off keeps what was read for when it is back on. Nothing a person wrote is ever logged.

## The Group tab

Rows, in this order. Group chat and Prayer come first; the rest match the web's page order:

1. **Group chat**, when the church has Messages on, the group's chat is on and the person is in the group
2. **Prayer**, with the number of new requests
3. **Announcements**
4. **Lessons**
5. **Serving**, for a member on a team or anyone who manages teams
6. **Supper club**, when the group has it on
7. **Give**
8. **About**

Then, under a **Leader** heading, for the group's leaders and anyone given Manage members or Manage teams:

9. **Group settings**, with the number of requests to join waiting

**Group chat** opens the group's conversation in the Messages tab's stack, with the Messages list beneath it, so Back lands on the list. The Android drawer has no Group chat row yet.

A row whose page is still on the web shows **On the web** and opens it in the in-app browser, signed in as the app's member: `openWeb` asks the web app for a one-time code with the member's access token and opens `/login?from=app#<code>`, the web sign-in page in the mode that trades it for the browser's session and opens the page. The first code for a member in that browser asks **Continue as** their address; signing out of the app ends that browser's session too.

**Group settings** is a pushed list of the web's sections, in the web's order and behind the web's permission for each. **Details**, **Requests**, **Privacy and joining**, **Invite links**, **Teams**, **Labels** and **Permissions** are pushed pages in the app. Requests has **Approve** and **Decline** on each row, side by side or stacked by `AdaptiveRow`, with a notice after each. Invite links, Teams and Labels have **+** in the header, which opens **Add invite link**, **Add team** or **Add label** as a modal with **Cancel** and **Add**; **Share link** opens the system share sheet with the link, and **Revoke link** and **Delete label** confirm in a system alert. A label row opens an action sheet with **Edit** and **Delete**. Teams lists each team as a card that opens its members, beside the list on a wide screen, with a **…** button for **Members**, **Team settings**, **Team permissions**, **Edit**, **Move up** and **Move down**; **Delete team** ends the **Edit team** modal and confirms in a system alert. A team's members have **Add person**, a pushed page with the header's search bar and **Add** on each row, and a **…** button on each name for **Make team lead** or **Remove as team lead** and **Remove from team**. **Team permissions**, shown to a leader only, is a pushed page with the same roles, permissions and **Save permissions** as a person's editor, and a team that gives permissions has a "Members get:" line on its card. **Serving emails** and a **Who has served** row sit under the teams; Who has served is a pushed page with a segmented control for its date range.

**Details** is a pushed form with **Save** in the header for all its sections at once: text fields for the name and description, the system color picker for the group color, switch rows for calendar subscriptions, reminders, Supper club and, while the church has Messages on, **Group chat**, and rows that check for **Default for new events**. **About hosting**, a text field under the Supper club switch, shows only while the switch is on, before any save. Group chat is on by default; turning it off hides the chat and stops new messages, and keeps what was sent for when it is back on. Going back with unsaved changes asks in a system alert. **Prayer team** sits at the end and saves on its own, confirming in a system alert that lists the team. **Privacy and joining** is switch and check rows that save as they change, with a notice after each and the old value back on a failure. **Permissions** is a list of the people who hold any, with **+** in the header for **Give permissions**; a row pushes the person's editor, or shows it beside the list from 600 points wide. The editor has the members to choose from as rows that check, **Start from a role** as rows that check, a live "Ticked:" line, a checkbox row per permission, and **Save permissions**.

In the Directory, someone who manages members, with one group shown, has **+** (**Add member**), a modal with the header's search bar, a row per person with **Add**, **Add member without an account** above them, and **Done**. A member's entry has a **…** button for **Edit member** and **Remove from group**. **Edit member** is a modal with **Cancel** and **Save**: the name, email and phone of a member without an account, **Role** for a leader to change, and **Labels** as rows that check. For a member without an account it also has **two42 account**, with **Invite to two42** and, for a leader, **Link to account** as secondary buttons that are off while the page has unsaved changes. Each opens a modal in Edit member's place, with **Cancel** in the header and its full-width send button in the page, where the label grows with the text size. Link to account lists nobody until a name is typed.

**Label members**, beside **Filter** when the group has a label, is a modal with **Done** and the header's search bar: the same **All**, **Male** and **Female** control and **Filter** as Members, a row per person that checks, and a bar at the bottom with the count of people chosen and **Labels**. People stay chosen while the list is searched or filtered. **Labels** opens a sheet sized to its content with a row per label that checks, or shows **Some** when only part of the chosen people have it. A tap saves at once, and a failure shows in the sheet.

**Give** is a pushed list of the group's funds. A fund opens in place, one at a time, and each payment method has one button that opens the payment app or copies the account; the app takes no payments. Whoever may add a fund has **+** in the header for **Add fund**, a modal with **Cancel** and **Add**: text fields, **Who receives it?** and **Second person** as rows that push the group's members with the header's search bar, **Retire on** as a switch with the native date picker, a switch per payment method with its account field, and **How members see it** as the fund's own card. A fund the person may edit has **Edit fund** under its methods, which opens the same modal with **Save**, ending in **Confirm fund** for a paused fund and whoever manages giving, **Retire fund** or **Reopen fund**, and **Delete fund**; confirming and deleting ask in a system alert. **Hidden from members** sits under the funds as cards with a status chip and **Edit** or **Review**. Give needs App Review's confirmation under App Store Review Guidelines 3.2.1(vii) and 3.2.2(iv) before a store build ships with it.

**Lessons** is a pushed list, with the lesson beside it from 600 points wide. Whoever manages lessons has **+** in the header, a native menu with **Add lesson** and **Add series**; a **Series** row at the top that pushes every series, with **+** for **Add series** and a **…** button on each for **Add lesson** and **Edit**; and **Needs summary** as a third segment. **Edit** sits beside **View lesson** on Most recent and in a lesson's header, for whoever manages lessons and the lesson's creator. A series' page has a **…** menu in the header with **Edit series** and **Add lesson**. **Add lesson**, **Edit lesson**, **Add series** and **Edit series** are modals with **Cancel** and the action; the lesson form lists the series as rows that check, with **Add series** opening its two fields in place, and **Date** as a switch with the native date picker. **Delete lesson** and **Delete series** end their edit forms and confirm in a system alert.

**About** is a pushed page: the group's name, its summary, **Meeting time and place** when set, and **Leadership**. A leader has **Edit** in the header, which opens **Edit About** as a modal with **Cancel** and **Save** and its own stack: the list, **Add member** with the header's search bar, and one person's **Title** and **Bio** with **Done**. Each Leadership entry has a **…** button for **Edit**, **Move up**, **Move down** and **Remove from page**. The summary is edited as plain text; one that holds formatting is shown read-only there and edited on the web.

**Prayer** is a pushed list of the chosen group's requests, with the header's search bar and the request beside the list on a wide screen. Its row counts the open requests posted in the last 14 days, and shows no number at zero or when they couldn't be counted. Home's Prayer section opens the same pages, with the Group tab's list beneath them.

**Serving** and **Supper club** open in the app. Neither row shows until its own read says the person gets it, and neither holds up the rest of the list. **Group chat** follows the same rule.

- **Serving** lists the group's teams and opens a team's dates. On a wide screen the list and the chosen team sit side by side. **Sign up** on a date is one tap when there is nothing to ask; when the member's spouse is on the team, or the team asks for the following weeks, the questions open in a sheet sized to its content. **Change** opens the same sheet, and **Cancel** asks in an alert. A team's page has a **Team chat** row under its title for the team's members, when the church has Messages on and the team's chat is on; it opens the conversation the way **Group chat** does.
- **Supper club** is one page that follows the rotation: the sign-up while sign-ups are open, then the member's table. The sign-up form, **What guests bring**, **Move supper** and **Change length** are modals with **Cancel** and the action in the header. **Move supper** uses the native date picker. **About hosting** shows the leader's text directly above **I can host** in the sign-up form, four lines at first with **Read more** when there is more, and in full as the last section of the page in every state; with no text, neither shows.
- Whoever manages the Supper club has **Manage rotation**, which pushes the rotation's page, and **Add rotation** and **Start next rotation** rows, which open the rotation form as a modal with **Cancel** and **Add** or **Save**. The rotation's page has **Edit rotation**, **End rotation** and, at every stage, **Delete rotation** in the header's **…** menu, a **…** button on each date for **Move date** and **Delete date**, and on each party for **Remove party**. **Move date** and **Add date** are modals with the native date picker; **Add party** and **Add hosting details** are modals too. **Tables** is pushed from the rotation's page: each party's **…** offers **Move to** and **Swap with**, a host is chosen from a native menu, and the tables sit two to a row from 600 points wide. **Published suppers** opens the same **Move supper**, **Change length** and **What guests bring** modals as a host's supper.
- A date or a reply is shown as taken only after the web app has answered, and the page then reads again. A refusal is shown in the web's words.
- A team lead, a leader or anyone with Manage teams has **Email the team** and **Team settings** under the team's name, each a modal with **Cancel** and the action in the header, and **Team members** under the dates, with **Add person** and a **…** button on each name. While the church has Messages on, Team settings ends with a **Team chat** switch, saved by the form's **Save**. When only the chat change fails the form says "The other settings were saved. Couldn’t change Team chat. Try again." and the switch shows as it was. Searching every team icon stays on the web.
- Whoever may fill a team's dates has **Add someone** on an open date and **Change** on a date a leader filled. Both open **Who's serving?**, a modal titled with the date, with **Cancel** and **Save** in the header, so Save stays in view on a long list. **Both or one of them?** and the line that says someone joins the team sit right under the chosen row. **Add someone new** is a second page of the same modal: **Back**, Android's back button and its gesture return to the list with what was typed kept.
- Home shows **Your next supper** and a card for each team with an open date, each reading on its own so a failure there leaves the rest of Home in place. A card opens its page in the Group tab, with the Group tab's list beneath it.

## Profile menu

The photo in the header opens a list of rows, the app's version of the web's account menu, in this order:

1. **My profile**
2. **Household**
3. **Notifications**
4. **Settings**
5. **Church admin**, under a **Church** heading, for church admins only
6. **Find a group**
7. **Help**, **Privacy**, **Terms**
8. **Sign out**, set apart as the last row, with the app's version beneath it. On a phone that holds the person's messages it opens a page that says what signing out does to them; otherwise it only asks

**Find a group** is a page inside the sheet: the church's **Add a group** or **Request a group** button, then each group with **Join**, **Request to join** or the member's standing in it. The button opens its form as a modal with **Cancel** and **Add group** or **Send request**. The same list opens as its own sheet, with **Done**, from the group switcher and from the screen a member with no group sees; **Directory** › **Groups** joins and requests in place.

It opens as a sheet over the current tab, with **Done** at the top right. Its pages, My profile, Household and Church admin's pages among them, open inside the sheet with a back button, so closing it returns the person to where they were.

**Preview my directory entry**, on My profile, pushes **How others see you** inside the sheet: the same entry view the Directory uses, with no edit button and no church-records notices. **Edit household member**, from Household, is a pushed form in the sheet for the household's primary member and spouse; it saves with one button at the end of the form, and changing someone to Child asks first in a system alert when the change deletes something.

**Notifications** holds this phone's notification switches and, in an **Email** card beneath them, the web's three email switches with the web's labels. Each saves on change and is disabled while a save is pending; a failed save puts the switch back and says so in a system alert.

**Settings** is one page of cards in the web's order: **Sign-in and security**, **Appearance**, **Feedback** and **Your data**. **Appearance** stands in for the web's Display card; it has no text size, since the app follows the phone's. Under **Sign-in and security**, **Change password**, **Change email** and **Passkeys** are full-width rows of equal height; the first two open their form under the rows. My profile's **Settings** row opens the same page; no row opens the web's Settings.

- **Send feedback** opens a modal form with **Cancel** and **Send** in the header: a segmented choice of **An idea** or **Something's broken**, and one required message field. It closes on success and Settings shows "Feedback sent."
- **Download my data** writes `my-two42-data.json` to a temporary file, hands it to the system share sheet, and removes the file when the sheet closes.
- **Delete my account** pushes a review page inside the sheet: the web's title, description, **What goes** and **What stays**, read from the web app. The destructive button at the end asks in a system alert before sending one delete. On success the app forgets the session on the phone and returns to sign-in; on failure it shows the web's sentence and stays signed in, and never sends the delete again by itself. An account that can't be deleted yet sees the web's reason and no button.

A page of the sheet opened from a tab, such as **Edit my details** or **Edit household** on a Directory entry, opens the sheet with the menu under it, so the back button leads to the menu and **Done** returns to the entry.

## Leader and church admin tools

Leader tools sit on the screen they change, so there is no separate leader area:

- **Calendar:** **+** adds an event; with **All groups** chosen it first asks **Add to** in an action sheet listing the groups the person manages. An event's page has a **…** menu in the header with **Edit event** and **Delete event**; beside the calendar on a wide screen, the same two are a **…** button next to the event's group name.
- **Announcements:** **+** adds an announcement, and a published one has **Edit** in its header. Both open the form as a modal with **Cancel** and the action (**Publish**, **Schedule** or **Save draft**), **When to publish** as a segmented control and **Publish on** in the native date picker; **Delete announcement** ends the edit form and is confirmed in an alert. **Drafts and scheduled** is a row at the top of Announcements for whoever manages them, with the count, and opens a pushed list whose rows open the edit form. Content is edited as plain text, one paragraph to a line; content that holds formatting is shown read-only there, kept as stored and edited on the web, as the About summary is.
- **Directory:** a person's page has the member actions; **+** adds a member.
- **Lessons:** **+** opens **Add lesson** or **Add series** in a menu, **Edit** is on a lesson for whoever manages lessons and its creator, **Series** lists every series to edit, and **Needs summary** lists lessons without a summary.
- **Give:** **+** adds a fund, **Edit fund** is on each fund the person may edit, and **Hidden from members** lists retired funds and funds waiting on review, with **Confirm fund** in the edit form.
- **Prayer:** a request's page has a **…** menu in the header with **Mark answered** for its author and **Delete request** for its author and, on a whole-group request, anyone who can moderate prayer; beside the list on a wide screen, the same items are a **…** button on the request. A comment someone can delete has **Delete** under it. Each delete is confirmed in a system alert. Who sees each item comes from the request and comment rows the web's prayer route returns, never from ids, so an anonymous request stays anonymous. **Share a request** has **Share with** as a segmented control when the group has a prayer team.
- **Home:** the To do card lists what is waiting, each row opening the screen where it is done. For a church admin it also lists the church's waiting requests, opening Church admin.
- **Group settings** holds what is set once: the group's details, who can find and join it, invite links, teams, labels and the switches.

A member sees the same screens without these buttons, rows and menu items. A button is shown only when it works for that person, decided by the same permission the web uses.

Calendar also has two things for every member. A date in **List** that takes replies has **Going**, **Maybe** and **Can't go** on its row, under the part of the row that opens the event; the chosen one carries a check mark. An event's page has the same three answers, and above them, for a member whose household has others in the group, **Who is this reply for?**: a row of at least 48 points for each person, with a check box, where only **You** is chosen when the page opens. An answer there shows as chosen only when every chosen person holds it, and a line for each answer under the buttons names the household people who gave it. **List** and Home answer for the member alone. Once saved, the answer folds to a check mark and its label, the household's lines and **Change answer**, which opens it again with **Note to the hosts** and **Save**. When the event has questions, asks about food needs or asks for head counts, an answer opens those fields first and saves nothing until **Save**; choices are the same pills as the answers, and others coming use the stepper. A repeating event has **Every date** under its answers, on its page and in **List**: **Going to every date** and **Can’t go to every date**, each a full-width pill of at least 48 points with the same check mark, and a line for each naming the household people who gave it. On the page they are for the people chosen above, their fields open under them with **Save for every date**, and only one of the two sets of fields is open. They don't fold. **Going** in **List** and on Home opens the event's page with **Going** picked when the event has a required question or asks about food needs. A host's page has **Download attendee list**, a full-width secondary button below **Send a message**, which opens the share sheet with a CSV file; a failure is an alert, and printing is on the web only. It has **Notes and answers** and **Food needs** under **Who's coming**, and the event form has **Questions** with **Add question** under its head count settings. **Subscribe**, under the view switch and on an event's page, opens a sheet sized to its content, the way the group switcher does: **This event** when it was opened from one, **All my groups** for a member of two or more, and a row per group.

**Church admin** is a row in the profile menu, shown only to church admins. It opens a list of the web's church admin pages, in the web's order: Members, Households, Groups, Requests, Reports, Usage and Church settings. All seven open inside the profile sheet. Its row shows the number of requests waiting, and Home's To do card lists them too as **Church requests**, so a church admin sees them without opening the menu. Every Church admin route is wrapped in `AdminOnly`, which sends anyone else back to the profile menu; the routes the pages call check the role again.

- **Requests:** a section per kind with something waiting (access, group, join), each with **Approve** and **Decline** in an `AdaptiveRow`. A decline that the web confirms is confirmed in a system alert with the web's copy. Each kind fails on its own, with its reference, so one failed read never hides the others.
- **Reports:** a card per report, newest first: its kind, where it was posted or who sent it, who reported it and when, the copy, photos, note and earlier messages, then the delete button and **Dismiss**, each the full width of the card. Every delete confirms in a system alert with the web's question; **Dismiss** does not ask. One report is acted on at a time. **Removed** follows, with the last 30 days. Photos open in the app's photo viewer. The reports live in the page alone and each photo is drawn with no cache, so nothing of a report stays on the phone once the page closes; keep it out of any kept page data, and never log it.
- **Members:** search in the header's search bar, the status tabs as a segmented control with counts, and the role filter as an action sheet. Each row's **…** button, or a long press, opens an action sheet of what the web's row menu has. **+** in the toolbar is a native menu with **Invite member**, a modal with **Cancel** and **Send invite**, and **Import members**. **Export members**, a share icon beside it, builds the web's member file and hands it to the share sheet; the file is written to its own temporary folder and removed when the sheet closes, and is never logged. From 600 pt the person opens beside the list.
- **Import members:** a modal with **Cancel** and **Send**; the count is in the preview and the confirmation, since in the header it leaves the title no room. **Choose a CSV file** opens the system document picker (`expo-document-picker`); the app's copy of the file is removed once read. The preview is the web's: the counts, the email column, **Select all new members** and a row per address that checks, with people who already joined locked. **Send** confirms in a system alert, since email can't be taken back, and sends one request to the web's route however often it is tapped.
- **A member's page:** **Role** opens an action sheet of the roles; every change is confirmed in an alert with the web's `roleChangeCopy`. **Edit member** pushes the profile form with **Email** and **Household** added. A member without an account has **Invite to two42** and **Link to account** in place of **Role**, which open the same two modals, under **Group named in the email** as rows that check when they are in several groups. **Delete account**, or **Delete member** for someone without an account, is at the end for anyone but the church admin themself, and in the Members row's menu as on the web.
- **Delete account** pushes a review page: the web's title, description, **What goes** and **What stays**, read from the web route that deletes. The destructive button at the end asks again in a system alert with the same title and description before sending one delete, which is never sent again by itself. Success returns to Members with "Account deleted."; photos left stored, an account already gone, a refusal or no answer are each said in the web's words, and a failure stays on the review. An account that can't be deleted yet shows the web's reason and no button.
- **Groups:** every group with its description, **Leader:** or **Leaders:**, **No leader** in the danger color, and its member count, with pull to refresh. Each row's **…** button, or a long press, offers **Manage leaders**. **+** in the toolbar opens **Add a group** as a modal with **Cancel** and **Add group** and the **Leader** search, the same form Find a group uses. A group pushes its page, beside the list from 600 pt: its people, leaders first, each opening their member page, **Manage leaders**, and the web's "You're not in this group" line, or **Open group** for a church admin in it, which closes the sheet onto that group. **Manage leaders** is a pushed page of the leaders, each with a **…** button for **Replace** and **Remove as leader**, which is confirmed in a system alert; **Add leader** pushes everyone who can lead, the group's members first, with the header's search bar and **Add** on each row. Changing a group's other members stays with its leaders in the group's Directory, as on the web. The web has no way to delete a group, so neither does the app.
- **Households:** every household with its address, home phone and members, the header's search bar for household, member or address, and pull to refresh. **+** in the toolbar opens **Add household** as a modal with **Cancel** and **Add**. A household pushes its page, beside the list from 600 pt: its members, each opening their member page, and **Listed without an account**, each person with a **…** button, or a long press, for **Edit** and **Remove**, which is confirmed in a system alert with the web's words. **Add someone** and **Edit** open the person's form as a modal with **Cancel** and **Add** or **Save**, and changing someone to Child asks first in a system alert when the change deletes something. **Edit household** opens the household form with **Save**; **Delete household** ends it and confirms in a system alert that says what goes. **Household photo** is a card with the photo, a button for **Add photo** or **Replace photo**, which opens the system photo picker, and **Remove photo**, which doesn't ask, as on the web. **Use your church's value** stays on the web.
- **Usage:** a segmented control for **Last 7 days**, **Last 30 days** and **Last 90 days**, then **Most opened pages** and **Pages with errors** as row groups, with pull to refresh.
- **Church settings:** the web's sections as headings, in its order, each control saving as it changes: switch rows, **Who can add groups**, **Invite links** and **Old prayer requests** as rows that check, **Role changes** as a row that pushes its list, 50 lines at a time with **Show more**, and **Time zone** as a row that pushes a searchable list (the header's search bar), US zones first; picking one saves it and goes back. A prayer request period confirms in a system alert with the web's copy. **Messages** is the last switch; once it is saved, the church admin's own Messages tab appears or goes at once, and someone on that tab lands on Home. A refused or zero-row save puts the control back and says so in a system alert; a success shows the web's sentence as a notice. A section whose read failed shows the failed state alone. The email sending domain and church records stay on the web.
- Household choice is an action sheet of the church's households; a church with more than fits one will need a searchable list.

To move a section into the app, give it a `route` in `screens/churchAdmin/sections.ts`, add the route under `app/(member)/profile/admin/`, and add its flow steps to one of the three church admin flows: `.maestro/church-admin.yaml` walks Requests and one member's page, `.maestro/church-admin-members.yaml` walks the rest of Members (invite, import, export and the Delete account review), and `.maestro/church-admin-groups.yaml` walks Groups, Households, Usage and Church settings. `.maestro/church-reports.yaml`, a flow group of its own, walks Reports, Role changes, Invite links, the Messages switch and a household's photo. Steps for a new section go in whichever is shortest, because each flow has to finish inside the time limit in `.maestro/run-flow.sh`.

## Native patterns

Every screen in the app follows these. A ticket links here instead of repeating them.

**Stacks and titles**
- Every tab is a native stack, styled by `stackOptions`, which sets the brand title font and never a header background. A page further in is pushed, with a title set through the stack and a back button with no label. A page never draws its own heading where the stack title belongs.

**Adding and editing**
- A form to add or edit opens as a modal, with **Cancel** on the left and the action on the right (**Save**, **Post**, **Add**), the way **Share a request** works.
- A short choice of three to six options opens a sheet sized to its content, the way the group switcher does, or a native menu.
- Two answers that change the result, such as **This date only** and **Every date**, are asked in an action sheet after the person taps Save or Delete.

**Menus and destructive actions**
- An item with two or more actions gets a **…** button that opens a native menu. The same menu opens on a long press of the item's row.
- **Delete** and **Remove** are marked destructive in menus and confirmed in an alert that names what goes.
- A list row may have one swipe action as a shortcut, for example **Delete** on a draft. Swiping is never the only way to do something.

**Lists and search**
- Long lists are a `FlatList` or `SectionList`, start under the header (`contentInsetAdjustmentBehavior="automatic"`) and pull to refresh.
- Short settings-style lists use `RowGroup` and `Row`.
- Search is the header's search bar (`headerSearchBarOptions`), never a text field in the page: Directory, Prayer, Lessons and church admin Members.
- The Directory's search bar shows on Members and Households only, and one typed query applies to whichever of the two is showing. Under the view switcher, Members has a segmented control for **All**, **Male** and **Female** with counts, and a **Filter** button when one group is shown and it has teams or labels. Filter opens a sheet sized to its content with **Teams** and **Labels** as rows that check, **Clear filters** and **Done**; the button reads "2 selected" while a filter is on. With one group shown, each person's labels are pills under their name: the label's color as a dot beside its name, never color alone.
- The Directory's **…** (More) button is a native menu with **Save everyone to my contacts** and, in the iPhone app only, **Print**. **Print** opens a modal with **Done**: **What to print**, **Groups** and **Photos** as rows that check, one **Print** button, and its messages on the page, never in an alert. **What to print** is **Contact list** or **Name cards**. While **Name cards** is chosen, a line under it says the cards include people who hide their details, its two styles, **Fold in half** and **Print on both sides**, are rows set in under it with their help text, and **Photos** isn't shown. It makes `Contact list.pdf` or `Name cards.pdf` with `expo-print` as a temporary file, hands it to the system share sheet, and removes the file when the sheet closes.

**Controls**
- On or off is a switch. Two to four views of one list are a segmented control. Dates and times use the native date picker.
- A new native control comes from an Expo module before a community library.

**Sharing and copying**
- An invite link or an export goes to the iOS share sheet.
- A calendar subscription opens its `webcal://` link, which iOS hands to the Calendar app; Calendar asks before it subscribes. The link is never shown, copied or logged in the app. On Android, when no app opens the link, the member can copy it or share it; it is still never logged.
- A copy, such as Zelle details, confirms with a short message and a light haptic tap.

**Feedback**
- Haptics are rare: success after Save, Post or a reply, and a selection tap on a segmented control.

**Text, touch and icons**
- Every text scales with the phone's text size, through `Text`. Every touch target is at least 44 points.
- An icon-only button has an accessibility label. A phone number, email or address is selectable.
- Icons are SF Symbols through `expo-symbols`, never an icon font.

**Color**
- The brand palette from `src/theme/tokens.ts`. This deliberately differs from Expo's advice to use iOS system colors: two42's palette and contrast rules are set in DESIGN.md, and the app keeps the same look as the web.
- **Settings** › **Appearance** offers **System** (the default), **Light** and **Dark**. System follows the phone's Light / Dark setting; Light or Dark overrides the whole app's interface style with `Appearance.setColorScheme` (`src/theme/appearance.ts`), so dynamic colors, the tab bar, sheets, alerts and `useColorScheme()` change together. The choice is kept on the phone and applied before the splash screen hides. Every token has a light and a dark value (`src/theme/palette.ts`) and is an iOS dynamic color, so a screen that uses tokens switches while it is open, without a restart.
- Headers take the phone's setting too: every stack passes `useStackOptions()` (`src/ui/stackOptions.ts`), because a stack with no header style keeps its bar in Light. Text placed in a header through `Stack.Toolbar.View` (the group chip's name, the profile button's initials) takes its color from `useHeaderColors()` (`src/theme/useHeaderColors.ts`) instead of a token, so it changes when the phone switches while the app is open.
- A screen never writes a color value. It reads a token, and a new color is added to the palette with both values and a row in the contrast list (`contrastPairs`), which a test checks: 4.5:1 for text, 3:1 for icons and dividers.
- Dark grounds are neutral: near-black and greys with no color cast, and the dark palette is not the light one inverted.
- Clay and Marigold are the same fills in both modes. Text and tints have their own dark values.
- White text goes on a Clay fill or a group's color only (`colors.white`). Text on the chosen segment or day, which is filled with the primary text color, uses `colors.onEspresso`.
- A group's color is chosen by a leader and is the same in both modes.

Each token's light and dark value is in DESIGN.md's [Dark mode](DESIGN.md#dark-mode) table.

Contrast in dark, each pair measured (WCAG 2 ratio). Text needs 4.5:1; icons and dividers need 3:1:

| Pair | on `paper` | on `card` | on `panel` | on `sunken` | on `field` | Floor |
|---|---|---|---|---|---|---|
| `espresso` text | 17.69 | 15.21 | 13.50 | 18.77 | 16.46 | 4.5 |
| `subtle` text | 13.01 | 11.18 | 9.93 | 13.80 | 12.10 | 4.5 |
| `muted` text | 8.27 | 7.11 | 6.31 | 8.77 | 7.69 | 4.5 |
| `clayText` text and tint | 9.83 | 8.45 | 7.50 | 10.43 | 9.15 | 4.5 |
| `marigoldText` text | 11.13 | 9.57 | 8.49 | 11.81 | 10.35 | 4.5 |
| `danger` text | 8.97 | 7.71 | 6.85 | 9.52 | 8.35 | 4.5 |
| `success` text | 11.44 | 9.84 | 8.73 | 12.14 | 10.64 | 4.5 |
| `clay` as an icon or fill edge | 4.36 | 3.75 | 3.33 | 4.63 | 4.06 | 3 |
| `marigold` as an icon | 9.18 | 7.89 | 7.00 | 9.74 | 8.54 | 3 |
| `hairline` divider | 4.32 | 3.72 | 3.30 | 4.59 | 4.02 | 3 |

| Pair on a fill or tint | Ratio | Floor |
|---|---|---|
| `white` on `clay` | 4.54 | 4.5 |
| `white` on `clayPressed` | 5.38 | 4.5 |
| `onEspresso` on `espresso` | 17.69 | 4.5 |
| `clayDeep` on `clayTint` | 10.93 | 4.5 |
| `clayText` on `clayTint` | 7.27 | 4.5 |
| `espresso` on `clayTint` | 13.08 | 4.5 |
| `subtle` on `clayTint` | 9.62 | 4.5 |
| `muted` on `clayTint` | 6.11 | 4.5 |
| `danger` on `dangerTint` | 6.90 | 4.5 |
| `espresso` on `dangerTint` | 13.61 | 4.5 |
| `success` on `successTint` | 8.21 | 4.5 |
| `espresso` on `successTint` | 12.69 | 4.5 |

The token names `espresso`, `paper` and `white` describe their light value. The light `hairline` is DESIGN.md's decorative divider and is below 3:1; only its dark value is held to that floor here.

**States**
- Loading, empty and error states use the words and layout in DESIGN.md's Page states.
- An ordinary page loads with `useKeptLoad`: opened again, it shows what it held last time in its first frame, and each return reads it again with no spinner. Only a pull down shows one.
- An edit form, or an Add or Send page, loads with `useLoad`, which shows the loading state until a fresh read lands. A form never uses the kept one: starting from an old value, it could save that value over another person's change. A form inside an ordinary page, such as **Change answer**, reads when it opens.
- A page about one thing inside a longer list, such as one prayer request, passes its read through `untilRead`. A list kept from before can't say that something is missing, so the page stays on its loading state until it has read again.
- `mobile/src/shared/pageLoads.test.ts` holds the list of forms, with the reason for each, and fails for a new `useLoad` that is not in it.

## Review before a PR is ready

Before an app change is called ready to merge:

1. **While building:** read the Expo skills before writing screens: `expo-router` for stacks, tabs, sheets and headers, `expo-native-ui` for controls, icons and layout, and `expo-ui` before adding a new control.
2. **Check the change against this page:** where the screen sits, its header and every pattern above that it uses.
3. **Checks:** `npm run typecheck`, `npm run lint` and `npm test` in `mobile/`.
4. **Simulator, Release build:** on the current iOS simulator, run the changed screens as a member, a leader and a church admin, with people who have photos, in light and in dark. Scroll each one so content passes under the header and the tab bar, and check it once with Reduce Transparency on. Attach screenshots to the PR. The tests do not run the React Compiler, so a screen that loops or freezes only shows up in a Release build.
5. **Docs:** the matching page under `docs-site/content/docs/` describes the app.
