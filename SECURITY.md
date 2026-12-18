# Security

To report a security problem in two42, use GitHub's private vulnerability reporting: [report a vulnerability](https://github.com/cwaits6/two42/security/advisories/new). Only the maintainers see the report, and you can follow the fix there. If you can't use GitHub, email [security@two42.io](mailto:security@two42.io) instead. Either way, say what you found and how to reproduce it. Please don't open a public issue, and don't touch real members' data while looking into it.

This covers the hosted service at two42.io, the phone apps, and the code in this repository.

Messages are end-to-end encrypted with OpenMLS. What that protects against and what it doesn't, and how it is checked, is in [`docs/design/MESSAGES-ENCRYPTION.md`](docs/design/MESSAGES-ENCRYPTION.md) ("Threat model").

If you run your own install, it's yours to run: its hosting, updates and data are your responsibility. Replace the contacts in this file and in [`public/.well-known/security.txt`](public/.well-known/security.txt) with your own, so reports about your install reach you.
