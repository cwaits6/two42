// Writes the image of a toolbar icon that ships inside the Android app, one vector drawable per
// Material Symbol in assets/toolbar/. Android shows it when the icon can't be drawn from the font.
// The outline is the glyph of the font expo-symbols draws, placed as expo-font's renderToImageAsync
// places it: at the left edge, in a line one em tall, centered by the font's ascent and descent.
// Run from mobile/:
//   node scripts/toolbar-icons.js <material_symbol>...   writes the named images
//   node scripts/toolbar-icons.js                        writes again every image already there
/* global __dirname */
const fs = require("node:fs");
const path = require("node:path");
const opentype = require("opentype.js");

const ASSETS = path.join(__dirname, "../assets/toolbar");
// The size the toolbar shows an icon at, in dp. It sets its own, so this only names the shape's box.
const SIZE = 24;

let loaded;
function font() {
  if (!loaded) {
    const file = fs.readFileSync(require.resolve("@expo-google-fonts/material-symbols/400Regular/MaterialSymbols_400Regular.ttf"));
    // The package's `exports` hides the table, so it is read by path.
    const table = path.join(path.dirname(require.resolve("expo-symbols/package.json")), "build/android/symbols.json");
    loaded = {
      face: opentype.parse(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength)),
      codes: JSON.parse(fs.readFileSync(table, "utf8")),
    };
  }
  return loaded;
}

const round = (value) => String(Math.round(value * 100) / 100);

/** The vector drawable of one Material Symbol, as the text of its file. */
function vectorDrawable(symbol) {
  const { face, codes } = font();
  const code = codes[symbol];
  if (code === undefined) throw new Error(`${symbol} is not a Material Symbol`);
  const glyph = face.charToGlyph(String.fromCodePoint(code));
  if (!glyph || glyph.index === 0) throw new Error(`The font has no outline for ${symbol}`);
  const em = face.unitsPerEm;
  const { ascender, descender } = face.tables.hhea;
  const baseline = (em - (ascender - descender)) / 2 + ascender;
  const width = glyph.advanceWidth;
  // At one em per em the outline keeps the font's units, and only its y axis turns to point down.
  const outline = glyph.getPath(0, baseline, em).toPathData(2);
  if (!outline) throw new Error(`The font's outline for ${symbol} is empty`);
  return [
    '<vector xmlns:android="http://schemas.android.com/apk/res/android"',
    `    android:width="${round((SIZE * width) / em)}dp"`,
    `    android:height="${SIZE}dp"`,
    `    android:viewportWidth="${width}"`,
    `    android:viewportHeight="${em}">`,
    "  <path",
    '      android:fillColor="#000000"',
    `      android:pathData="${outline}"/>`,
    "</vector>",
    "",
  ].join("\n");
}

module.exports = { vectorDrawable, ASSETS };

if (require.main === module) {
  const named = process.argv.slice(2);
  const existing = fs.existsSync(ASSETS) ? fs.readdirSync(ASSETS).filter((file) => file.endsWith(".xml")).map((file) => file.slice(0, -4)) : [];
  const symbols = named.length > 0 ? named : existing;
  fs.mkdirSync(ASSETS, { recursive: true });
  for (const symbol of symbols) {
    fs.writeFileSync(path.join(ASSETS, `${symbol}.xml`), vectorDrawable(symbol));
    process.stdout.write(`assets/toolbar/${symbol}.xml\n`);
  }
}
