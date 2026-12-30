# two42-credentials

Makes and uses the person's two42 passkey, to sign in and to give the app the
secret that locks their Messages key. A local module, linked into the app from
`mobile/modules/` with no entry in `package.json`.

- `available()` says whether this phone can use a passkey: an iPhone with a
  passcode, or Android 9 or later with a screen lock and Google Play services
  or another password app.
- `biometry()` says whether an iPhone or iPad has Face ID (`face`) or Touch ID
  (`touch`), without asking for it. It is `null` on one with neither, and
  Android has no such function.
- `createPasskey(host, challenge, userId, name, salt, exclude, secretNeeded)`
  asks the phone to make a passkey, with Face ID, Touch ID, a fingerprint or
  the passcode required. With `secretNeeded`, a phone that can never give the
  secret makes none.
- `usePasskey(host, challenge, salt, allow)` asks for one of the passkeys in
  `allow`.
- `signIn(host, challenge, salt)` asks for any passkey the person has for the
  host, and also gives what the server checks to sign them in.
- All three ask for the passkey's secret for `salt` through the WebAuthn PRF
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
- On Android the host's `/.well-known/assetlinks.json` names the app instead,
  with `delegate_permission/common.get_login_creds`.
- iOS gives the secret on iOS 18 or later. Before it, `signIn` and a
  `createPasskey` without `secretNeeded` still work, with no secret, and the
  rest answer `failed` with `TooOld`. Before iOS 17.4 the phone can't be told
  which passkeys to leave alone, so `createPasskey` with an `exclude` list
  answers `TooOld` too.
- On Android the password app answers with one piece of JSON that has the secret
  in it. The Kotlin module takes that apart, so it never reaches JavaScript.
- Nothing here keeps, logs or sends the secret.

`credentials` is null in a build without the module. The app then turns on
backup with a key, and shows nothing about signing in with a passkey.

`src/data/messages/passkey.ts` is the only caller.
