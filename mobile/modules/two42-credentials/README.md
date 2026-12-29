# two42-credentials

Saves the person's Messages key to their phone's password app, so a new phone
can fill it back with AutoFill. A local module, linked into the app from
`mobile/modules/` with no entry in `package.json`.

- `savePassword(domain, account, password, title)` asks the person, then saves. On iOS
  26.2 and later it calls `ASCredentialDataManager.save(password:for:title:anchor:)`,
  which saves to the password app the person has chosen, if that app takes saves
  from other apps. Before iOS 26.2 the only call is `SecAddSharedWebCredential`,
  which saves only to Apple's own password store.
- It answers with a `result`:
  - `saved`: the system said the password was saved. Only the older call says so.
  - `asked`: the newer call returned. Apple says that means only that the
    request was well formed: the person may have saved, refused, or seen nothing.
    The app has to ask them.
  - `declined`: the person refused, and the system said so.
  - `failed`: nothing was saved. `code` is the last part of the error's domain
    and its number, such as `AuthorizationError.1004`, or `NoWindow` when the app
    had no window to show the sheet over.
- The domain is the web app's host (`app.two42.io` in production). The app's
  Associated Domains entitlement names it as `webcredentials:<host>`, and the
  host's `/.well-known/apple-app-site-association` names the app under
  `webcredentials`. Without both, nothing saves.
- The account name is "Messages key" with the person's name after it, never
  their sign-in email, so the entry can't take the place of their saved two42
  password.
- `title` names the entry on iOS 26.2 and later. Without one, password apps show
  the domain. Apple gives no way to fill in an entry's note.
- Nothing here keeps or logs the password, or returns an error's text.

iPhone only. `credentials` is null elsewhere, and the app shows that the key
wasn't saved, with how to add it by hand and the other ways to keep it.

`src/screens/messages/backup/` is the only caller.
