#!/usr/bin/env node
// Renders the link-preview image a chat app shows for a two42 link: the
// wordmark, unchanged, centered on Warm Paper. Run by hand after the wordmark
// changes and commit the output; the build never runs it.
//
//   node scripts/brand/render-link-preview.mjs

import { copyFile, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const WIDTH = 1200;
const HEIGHT = 630;
const WARM_PAPER = "#F4EEE2";
// Chat apps crop the card toward a centered square. At this width the whole
// wordmark stays inside the centered 630-wide square with margin to spare.
const WORDMARK_WIDTH = 520;

const root = new URL("../../", import.meta.url);
const wordmarkSvg = await readFile(new URL("public/brand/two42-wordmark.svg", root));

// A density well above the output size, so the downscale is what antialiases.
const wordmark = await sharp(wordmarkSvg, { density: 300 })
  .resize({ width: WORDMARK_WIDTH })
  .png()
  .toBuffer();

const openGraph = fileURLToPath(new URL("app/opengraph-image.png", root));
const twitter = fileURLToPath(new URL("app/twitter-image.png", root));

await sharp({ create: { width: WIDTH, height: HEIGHT, channels: 3, background: WARM_PAPER } })
  .composite([{ input: wordmark, gravity: "centre" }])
  .png({ compressionLevel: 9, palette: false })
  .toFile(openGraph);
await copyFile(openGraph, twitter);

process.stdout.write(`Wrote ${openGraph} and ${twitter}\n`);
