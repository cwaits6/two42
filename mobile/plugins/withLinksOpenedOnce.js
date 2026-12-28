// Android starts a closed app from Recents, or after ending it in the
// background, with the intent that first opened it. When that was a link, the
// app would follow it again: an emailed answer would be saved over a newer
// one. So MainActivity drops the link of an intent it has already been given,
// and keeps the newest intent, so a link tapped as the app starts again is the
// one that opens.
const { CodeGenerator, withMainActivity } = require("expo/config-plugins");

const ON_CREATE = `    if (savedInstanceState != null || (intent.flags and android.content.Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) {
      intent.data = null
    }`;

const ON_NEW_INTENT = `  override fun onNewIntent(intent: android.content.Intent) {
    setIntent(intent)
    super.onNewIntent(intent)
  }
`;

/** Throws when the template's MainActivity no longer has the lines it goes beside, so a build never ships without it. */
function openLinksOnce(contents) {
  const created = CodeGenerator.mergeContents({
    src: contents,
    newSrc: ON_CREATE,
    tag: "two42-links-opened-once-create",
    // Before super.onCreate, where Expo's and React Native's listeners read the intent.
    anchor: /super\.onCreate\(null\)/,
    offset: 0,
    comment: "    //",
  }).contents;
  return CodeGenerator.mergeContents({
    src: created,
    newSrc: ON_NEW_INTENT,
    tag: "two42-links-opened-once-new-intent",
    anchor: /^class MainActivity : ReactActivity\(\) \{/,
    offset: 1,
    comment: "  //",
  }).contents;
}

function withLinksOpenedOnce(config) {
  return withMainActivity(config, (c) => {
    c.modResults.contents = openLinksOnce(c.modResults.contents);
    return c;
  });
}

module.exports = withLinksOpenedOnce;
module.exports.openLinksOnce = openLinksOnce;
