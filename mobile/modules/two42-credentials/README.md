# two42-credentials

Makes and uses the person's two42 passkey, and gives the app the secret that
locks their Messages key. A local module, linked into the app from
`mobile/modules/` with no entry in `package.json`.

- `createPasskey(host, challenge, userId, name, salt, exclude)` asks the phone
  to make a passkey, with Face ID, Touch ID or the passcode required.
- `usePasskey(host, challenge, salt, allow)` asks for one of the passkeys in
  `allow`.
- Both ask for the passkey's secret for `salt` through the WebAuthn PRF
  extension: the same passkey and salt always give the same 32 bytes, and only
  the passkey can give them.

Each answers with a `result`:

| Result | Meaning |
| --- | --- |
| `ok` | Done. `secret` is there only when the password app gave it. |
| `declined` | The person cancelled. |
| `excluded` | The password app already has a passkey in `exclude`. |
| `busy` | Another request is still showing. |
| `failed` | Nothing was made or used. `code` is a fixed word such as `TooOld`, or the end of the error's domain and its number, never its description. |

Password apps differ. When a passkey is made, `secretSupported` can be true
with no `secret`: the app then gives it only when the passkey is used. So the
caller checks both times, and never assumes a secret.

`TooOld`, `BadInput`, `NoAttestation` and `OtherCredential` come out the same
every time, so the caller asks for the key. Any other `failed` may pass, so
restoring offers **Try again** first.

- The host is the web app's (`app.two42.io` in production). The app's
  Associated Domains entitlement names it as `webcredentials:<host>`, and the
  host's `/.well-known/apple-app-site-association` names the app under
  `webcredentials`. Without both, every request fails.
- The secret is needed, so it runs on iOS 18 or later; earlier versions answer
  `failed` with `TooOld`.
- Nothing here keeps, logs or sends the secret.

`credentials` is null in a build without the module, which today includes
Android. The app then turns on backup with a key instead.

`src/data/messages/passkey.ts` is the only caller.
