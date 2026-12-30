# Changing something an installed app uses

The phone app stays installed for months, and every installed version talks to the same database and the same API as the newest one. A change that removes or renames a table, column, function or API route breaks every app still using it, and an installed app can't be fixed from here.

So a change to anything a released app version uses goes in three steps, each its own pull request and its own release: **add, move, remove**.

## The three steps

1. **Add.** Add the new table, column, function or route alongside the old one. The old one keeps working exactly as before. Mark it deprecated in the same pull request:
   - in the database, with a comment in the migration: `comment on column public.events.location is 'Deprecated: use place. Remove once no supported app version reads it.';`
   - in the [table below](#deprecated-waiting-for-removal), with the version that added its replacement.
2. **Move.** The web app and the next phone app version read and write the new one. Older app versions keep using the old one, so the server keeps both in step for as long as both exist (a trigger, a generated column, or a function that writes both).
3. **Remove.** A later pull request removes the old one. That same pull request raises the minimum supported app version to the first version that no longer uses it, and takes the row out of the table below.

Steps 1 and 2 never raise the minimum, and neither does any release that removes nothing. Most releases change nothing an older app can notice.

A change that only adds, such as a new table for a new feature, is step 1 with nothing to follow.

## Example

Events need a place with a name and an address, where `events.location` holds one line of text.

| Release | Pull request | What ships | Minimum |
|---|---|---|---|
| 0.41.0 | Add | `events.place_name` and `events.place_address`, filled from `location` by a trigger on every write. `location` is commented as deprecated and listed below. | unchanged |
| 0.42.0 | Move | The web app and phone app 0.42.0 read and write the two new columns. App 0.41.0 and older still read and write `location`; the trigger keeps all three in step. | unchanged |
| 0.45.0 | Remove | The migration drops `location` and the trigger. `lib/appVersion/minimum.json` goes to `0.42.0` for both platforms. | `0.42.0` |

From the 0.45.0 release on, someone opening app 0.41.0 sees the update screen instead of an event list that fails to load. Everyone on 0.42.0 or newer sees nothing.

## The minimum supported version

[`lib/appVersion/minimum.json`](../../lib/appVersion/minimum.json) holds one version for each platform:

```json
{
  "ios": "0.0.0",
  "android": "0.0.0"
}
```

`0.0.0` means every version is supported. The web app serves the file at `/api/app-version`, with no sign-in. The phone app reads it at launch and each time it returns to the foreground. An app below its platform's minimum shows only the update screen: "To keep using two42, update to the latest version", with a button to the App Store or Google Play. If the app can't read the minimum, it carries on as normal.

Rules for the file:

- **Only a removal pull request changes it.** Production deploys from the release tag, so the new minimum goes live with the release that removes the old object, and never before. Never edit it to push people to a newer version for any other reason.
- **Set it to the first app version that no longer uses what is being removed**, the version that shipped the move. That version has to be in the App Store and Google Play before the removal merges, or the update screen sends people to a store with nothing newer to install.
- **Raise only the platform that is affected** when a removal touches something only one platform's app used.
- **Never lower it.** A version below an earlier minimum may depend on something already removed.

`lib/appVersion/minimum.test.ts` fails when a value is not `x.y.z` or is above the app version in `mobile/app.config.ts`.

A removal pull request says which case it is in its **Schema change** section: it raises the minimum, or it says why no supported app version uses what it removes (for example, only the web app ever read it).

## What counts as "an installed app uses it"

Anything the phone app reaches: a table or view it selects from, a column it reads or writes, a function it calls through `rpc()`, an API route under `app/api/` it calls, a storage path, a Realtime topic, and the shape of each of their answers. Search `mobile/src/` for the name before removing or renaming anything. Changing what a column means, or tightening a check so an older app's write fails, breaks an installed app the same way a removal does.

The web app has no installed versions: a tab left open gets the "new version" notice and reloads.

## Deprecated, waiting for removal

| Object | Replaced by | Deprecated in | Removal raises the minimum to |
|---|---|---|---|
| `profiles.email_event_reminders` | `notification_choices.email_reminders` | 0.42.0 | 0.42.0 |
| `push_devices.event_reminders` | `notification_choices.push_reminders` | 0.42.0 | 0.42.0 |
| `push_devices.announcements` | `notification_choices.push_announcements` | 0.42.0 | 0.42.0 |
| `profiles.created_at` (every row holds null) | `account_dates`, read through `group_member_dates()` | 0.42.0 | 0.42.0 |
| `messages_backups.passkey_id` | `messages_backup_passkeys.passkey_id` | 0.43.0 | 0.43.0 |
| `messages_backups.passkey_sealed_key` | `messages_backup_passkeys.sealed_key` | 0.43.0 | 0.43.0 |
