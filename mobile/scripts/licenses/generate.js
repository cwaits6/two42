// Writes src/licenses/notices.generated.json, the Open source licenses page's
// data, from what is installed (see notices.js). Runs after every npm install
// (postinstall) and on EAS after `pod install` (eas-build-post-install), so a
// build always carries the notices of what it was built from. The file is not
// committed.
/* global __dirname */
const fs = require("node:fs");
const path = require("node:path");
const { build } = require("./notices");

const MOBILE = path.join(__dirname, "..", "..");
const OUTPUT = path.join(MOBILE, "src", "licenses", "notices.generated.json");

const notices = build({ mobileDir: MOBILE, repoRoot: path.join(MOBILE, "..") });
fs.mkdirSync(path.dirname(OUTPUT), { recursive: true });
fs.writeFileSync(OUTPUT, JSON.stringify(notices));
const size = fs.statSync(OUTPUT).size;
process.stdout.write(
  `Open source notices: ${notices.packages.length} entries, ${notices.texts.length} texts, ${(size / 1024).toFixed(0)} KB\n`,
);
