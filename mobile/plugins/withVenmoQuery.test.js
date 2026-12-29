/* global it, expect */
const withVenmoQuery = require("./withVenmoQuery");

const { addVenmoQuery } = withVenmoQuery;

const venmo = {
  action: [{ $: { "android:name": "android.intent.action.VIEW" } }],
  data: [{ $: { "android:scheme": "venmo" } }],
};

it("asks about Venmo's links in a manifest that asks about nothing", () => {
  expect(addVenmoQuery({ manifest: {} }).manifest.queries).toEqual([{ intent: [venmo] }]);
});

it("keeps what the manifest already asks about", () => {
  const https = { action: [{ $: { "android:name": "android.intent.action.VIEW" } }], data: [{ $: { "android:scheme": "https" } }] };
  const other = { package: [{ $: { "android:name": "com.example.app" } }] };
  const bare = { action: [{ $: { "android:name": "android.intent.action.SEND" } }] };
  const { queries } = addVenmoQuery({ manifest: { queries: [{ intent: [https, bare] }, other] } }).manifest;
  expect(queries).toEqual([{ intent: [https, bare, venmo] }, other]);
});

it("asks once, however often the project is generated", () => {
  const twice = addVenmoQuery(addVenmoQuery({ manifest: {} }));
  expect(twice.manifest.queries).toEqual([{ intent: [venmo] }]);
});

it("writes the question into the manifest the build generates", async () => {
  const config = withVenmoQuery({ name: "x", slug: "x" });
  const built = await config.mods.android.manifest({
    ...config,
    modResults: { manifest: {} },
    modRequest: { platform: "android", modName: "manifest" },
  });
  expect(built.modResults.manifest.queries).toEqual([{ intent: [venmo] }]);
});
