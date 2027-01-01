// Android 11 and later hide other apps from this one unless the manifest says which links it asks about.
// Give asks whether Venmo is on the phone before opening it, as LSApplicationQueriesSchemes allows on iPhone.
const { withAndroidManifest } = require("expo/config-plugins");

const SCHEME = "venmo";

function addVenmoQuery(androidManifest) {
  const { manifest } = androidManifest;
  const queries = manifest.queries ?? [];
  const asked = queries.some((query) =>
    query.intent?.some((intent) => intent.data?.some((data) => data.$["android:scheme"] === SCHEME)),
  );
  if (asked) return androidManifest;
  const intent = {
    action: [{ $: { "android:name": "android.intent.action.VIEW" } }],
    data: [{ $: { "android:scheme": SCHEME } }],
  };
  const [first = {}, ...rest] = queries;
  manifest.queries = [{ ...first, intent: [...(first.intent ?? []), intent] }, ...rest];
  return androidManifest;
}

module.exports = (config) =>
  withAndroidManifest(config, (mod) => {
    mod.modResults = addVenmoQuery(mod.modResults);
    return mod;
  });
module.exports.addVenmoQuery = addVenmoQuery;
