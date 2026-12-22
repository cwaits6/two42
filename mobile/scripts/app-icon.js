// Draws every two42 icon from the wordmark's own 42, in white on flat Clay:
//   assets/icon.png         the iPhone app icon, 1024×1024, no alpha
//   assets/splash-icon.png  the same artwork at 400×400
//   assets/adaptive-icon.png  the Android icon's foreground, 1024×1024: the 42 alone on a
//                             clear ground, which Android masks, tints and lays over Clay
//   ../app/apple-icon.png   the website's home-screen icon, 180×180, no alpha
//   ../app/icon.svg         the website's tab icon, with rounded corners
//   ../app/favicon.ico      the same tab icon at 16, 32 and 48 pixels, for browsers that ask for it
//   ../public/brand/two42-mark.svg  the brand mark, the same file as the tab icon
// The outlines are the Clay path of public/brand/two42-wordmark.svg, only scaled and moved.
// Run from mobile/: node scripts/app-icon.js
// sharp is the repo root's dependency, so `npm ci` must have run there first.
/* global __dirname, Buffer */
const fs = require("node:fs");
const path = require("node:path");
const sharp = require("sharp");

const CLAY = "#B85C38";
const WHITE = "#FFFFFF";
const SIZE = 1024;
// The share of the icon's width the 42 spans.
const WIDTH_SHARE = 0.877;
// Android shows only the middle 61% of a foreground for certain, whatever shape the launcher cuts.
const ADAPTIVE_WIDTH_SHARE = 0.5;

const WORDMARK = path.join(__dirname, "../../public/brand/two42-wordmark.svg");
const ASSETS = path.join(__dirname, "../assets");
const WEB_APP = path.join(__dirname, "../../app");
const BRAND_MARK = path.join(__dirname, "../../public/brand/two42-mark.svg");

function wordmark42() {
  const svg = fs.readFileSync(WORDMARK, "utf8");
  if (!svg.includes('<g transform="scale(1 -1)">')) {
    throw new Error("The wordmark no longer draws its paths inside one scale(1 -1) group.");
  }
  const paths = [...svg.matchAll(/<path fill="#B85C38" d="([^"]+)"/g)];
  if (paths.length !== 1) throw new Error(`Expected one Clay path in the wordmark, found ${paths.length}.`);
  return paths[0][1];
}

/** The exact box of a path that uses only absolute M, L, H, V, Q and Z. */
function boundingBox(d) {
  const box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  const add = (x, y) => {
    box.minX = Math.min(box.minX, x);
    box.maxX = Math.max(box.maxX, x);
    box.minY = Math.min(box.minY, y);
    box.maxY = Math.max(box.maxY, y);
  };
  // Where a quadratic curve turns back on one axis, which can lie outside its end points.
  const turn = (from, control, to) => {
    const t = (from - control) / (from - 2 * control + to);
    return t > 0 && t < 1 ? (1 - t) * (1 - t) * from + 2 * (1 - t) * t * control + t * t * to : from;
  };
  let x = 0;
  let y = 0;
  for (const [, command, rest] of d.matchAll(/([A-Za-z])([^A-Za-z]*)/g)) {
    const n = rest.trim() === "" ? [] : rest.trim().split(/[\s,]+/).map(Number);
    if (n.some(Number.isNaN)) throw new Error(`Unreadable numbers after ${command} in the wordmark path.`);
    if (command === "M" || command === "L") {
      for (let i = 0; i < n.length; i += 2) {
        [x, y] = [n[i], n[i + 1]];
        add(x, y);
      }
    } else if (command === "H") {
      for (const value of n) add((x = value), y);
    } else if (command === "V") {
      for (const value of n) add(x, (y = value));
    } else if (command === "Q") {
      for (let i = 0; i < n.length; i += 4) {
        const [cx, cy, toX, toY] = n.slice(i, i + 4);
        add(turn(x, cx, toX), turn(y, cy, toY));
        [x, y] = [toX, toY];
        add(x, y);
      }
    } else if (command !== "Z") {
      throw new Error(`The wordmark path uses ${command}, which this script cannot measure.`);
    }
  }
  return box;
}

function iconSvg({ corner = 0, label = false, widthShare = WIDTH_SHARE, ground = true } = {}) {
  const d = wordmark42();
  const box = boundingBox(d);
  const scale = (SIZE * widthShare) / (box.maxX - box.minX);
  const centerX = (box.minX + box.maxX) / 2;
  const centerY = (box.minY + box.maxY) / 2;
  // The path is drawn y-up, as in the wordmark, so the vertical scale is negative.
  const place = `translate(${SIZE / 2} ${SIZE / 2}) scale(${scale} ${-scale}) translate(${-centerX} ${-centerY})`;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SIZE} ${SIZE}"` +
    (label ? ` role="img" aria-label="two42"><title>two42</title>` : ">") +
    (ground ? `<rect width="${SIZE}" height="${SIZE}" rx="${corner}" fill="${CLAY}"/>` : "") +
    `<path transform="${place}" fill="${WHITE}" d="${d}"/>` +
    `</svg>`
  );
}

async function write(file, pixels, svg) {
  await sharp(Buffer.from(svg), { density: (72 * pixels) / SIZE })
    .resize(pixels, pixels)
    .flatten({ background: CLAY })
    .removeAlpha()
    .png()
    .toFile(file);
  process.stdout.write(`${path.relative(process.cwd(), file)} ${pixels}×${pixels}\n`);
}

async function writeClear(file, pixels, svg) {
  await sharp(Buffer.from(svg), { density: (72 * pixels) / SIZE })
    .resize(pixels, pixels)
    .png()
    .toFile(file);
  process.stdout.write(`${path.relative(process.cwd(), file)} ${pixels}×${pixels}\n`);
}

// An .ico file is a directory of images; each one here is a PNG, which every current browser reads.
async function writeFavicon(file, svg, sizes) {
  const images = await Promise.all(
    sizes.map((pixels) =>
      sharp(Buffer.from(svg), { density: (72 * pixels) / SIZE })
        .resize(pixels, pixels)
        .png()
        .toBuffer(),
    ),
  );
  const header = Buffer.alloc(6 + 16 * sizes.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(sizes.length, 4);
  let offset = header.length;
  sizes.forEach((pixels, i) => {
    const entry = 6 + 16 * i;
    header.writeUInt8(pixels, entry);
    header.writeUInt8(pixels, entry + 1);
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(images[i].length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += images[i].length;
  });
  fs.writeFileSync(file, Buffer.concat([header, ...images]));
  process.stdout.write(`${path.relative(process.cwd(), file)} ${sizes.join(", ")}\n`);
}

async function main() {
  const svg = iconSvg();
  await write(path.join(ASSETS, "icon.png"), SIZE, svg);
  await write(path.join(ASSETS, "splash-icon.png"), 400, svg);
  await write(path.join(WEB_APP, "apple-icon.png"), 180, svg);
  await writeClear(
    path.join(ASSETS, "adaptive-icon.png"),
    SIZE,
    iconSvg({ widthShare: ADAPTIVE_WIDTH_SHARE, ground: false }),
  );
  // iOS and the home screen round the PNGs themselves; a browser tab shows the SVG as drawn.
  const tab = path.join(WEB_APP, "icon.svg");
  const tabSvg = iconSvg({ corner: SIZE * 0.24, label: true });
  fs.writeFileSync(tab, `${tabSvg}\n`);
  fs.copyFileSync(tab, BRAND_MARK);
  process.stdout.write(`${path.relative(process.cwd(), tab)}\n`);
  await writeFavicon(path.join(WEB_APP, "favicon.ico"), tabSvg, [16, 32, 48]);
}

main().catch((error) => {
  process.stderr.write(`${error.stack}\n`);
  process.exit(1);
});
