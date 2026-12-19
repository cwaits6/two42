# two42-credentials

Saves the person's Messages key to their phone's password app, so a new phone
can fill it back with AutoFill. A local module, linked into the app from
`mobile/modules/` with no entry in `package.json`.

- `savePassword(domain, account, password)` calls
  `SecAddSharedWebCredential`, which asks the person before it saves. It
  answers `saved` only when the system says the password was saved, and
  `not_saved` for everything else.
- The domain is the web app's host (`app.two42.io` in production). The app's
  Associated Domains entitlement names it as `webcredentials:<host>`, and the
  host's `/.well-known/apple-app-site-association` names the app under
  `webcredentials`. Without both, nothing saves.
- The account name is "Messages key", never the person's sign-in email, so
  the entry can't take the place of their saved two42 password.
- Nothing here keeps or logs the password.

iPhone only. `credentials` is null elsewhere, and the app shows that the key
wasn't saved, with the other ways to keep it.

`src/screens/messages/backup/` is the only caller.
