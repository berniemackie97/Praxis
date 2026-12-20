#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- A one-shot asset tool; synchronous Node APIs keep it small.
// Draws every Praxis icon and welcome image from the one mark in lib/praxis-mark.ts. Run it after
// changing the mark or a channel color, and after an upstream merge that touched an icon.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { duration, layers, motion } from "../packages/client-runtime/src/welcomeMotion.ts";
import sharp from "sharp";

import { BRAND_ASSET_PATHS, DEVELOPMENT_PUBLIC_ICON_OVERRIDES } from "./lib/brand-assets.ts";
import { encodePngIco, WINDOWS_ICON_SIZES } from "./lib/icon-export.ts";
import { PRAXIS_MARK_BOUNDS, PRAXIS_MARK_PATH } from "./lib/praxis-mark.ts";

const root = NodePath.resolve(import.meta.dirname, "..");
const resolve = (path: string) => NodePath.join(root, path);
const write = (path: string, contents: string | Buffer) => {
  NodeFS.writeFileSync(resolve(path), contents);
  console.log(`wrote ${path}`);
};

interface Channel {
  readonly project: string;
  /** Top and bottom of the icon background. */
  readonly colors: readonly [string, string];
  readonly full: ReadonlyArray<string>;
  readonly macos: string;
  readonly web: Readonly<Record<16 | 32 | 180 | 192 | 512, string>>;
  readonly ico: ReadonlyArray<string>;
  readonly androidBackground?: string;
}

const CHANNELS: ReadonlyArray<Channel> = [
  {
    project: BRAND_ASSET_PATHS.developmentIconComposerProject,
    colors: ["#f08a24", "#a63f0a"],
    full: [BRAND_ASSET_PATHS.developmentIosIconPng, BRAND_ASSET_PATHS.developmentUniversalIconPng],
    macos: BRAND_ASSET_PATHS.developmentDesktopIconPng,
    web: {
      16: BRAND_ASSET_PATHS.developmentWebFavicon16Png,
      32: BRAND_ASSET_PATHS.developmentWebFavicon32Png,
      180: BRAND_ASSET_PATHS.developmentWebAppleTouchIconPng,
      192: BRAND_ASSET_PATHS.developmentWebIcon192Png,
      512: BRAND_ASSET_PATHS.developmentWebIcon512Png,
    },
    ico: [BRAND_ASSET_PATHS.developmentWebFaviconIco, BRAND_ASSET_PATHS.developmentWindowsIconIco],
    androidBackground: "apps/mobile/assets/android-icon-background-dev.png",
  },
  {
    project: BRAND_ASSET_PATHS.nightlyIconComposerProject,
    colors: ["#5a3bbd", "#1d1148"],
    full: [BRAND_ASSET_PATHS.nightlyIosIconPng, BRAND_ASSET_PATHS.nightlyLinuxIconPng],
    macos: BRAND_ASSET_PATHS.nightlyMacIconPng,
    web: {
      16: BRAND_ASSET_PATHS.nightlyWebFavicon16Png,
      32: BRAND_ASSET_PATHS.nightlyWebFavicon32Png,
      180: BRAND_ASSET_PATHS.nightlyWebAppleTouchIconPng,
      192: BRAND_ASSET_PATHS.nightlyWebIcon192Png,
      512: BRAND_ASSET_PATHS.nightlyWebIcon512Png,
    },
    ico: [BRAND_ASSET_PATHS.nightlyWebFaviconIco, BRAND_ASSET_PATHS.nightlyWindowsIconIco],
    androidBackground: "apps/mobile/assets/android-icon-background-nightly.png",
  },
  {
    project: BRAND_ASSET_PATHS.productionIconComposerProject,
    colors: ["#23262e", "#08090b"],
    full: [BRAND_ASSET_PATHS.productionIosIconPng, BRAND_ASSET_PATHS.productionLinuxIconPng],
    macos: BRAND_ASSET_PATHS.productionMacIconPng,
    web: {
      16: BRAND_ASSET_PATHS.productionWebFavicon16Png,
      32: BRAND_ASSET_PATHS.productionWebFavicon32Png,
      180: BRAND_ASSET_PATHS.productionWebAppleTouchIconPng,
      192: BRAND_ASSET_PATHS.productionWebIcon192Png,
      512: BRAND_ASSET_PATHS.productionWebIcon512Png,
    },
    ico: [BRAND_ASSET_PATHS.productionWebFaviconIco, BRAND_ASSET_PATHS.productionWindowsIconIco],
  },
];

/** The mark, `height` tall and centered on (cx, cy). */
function mark(cx: number, cy: number, height: number, fill = "#fff"): string {
  const { x, y, width, height: markHeight } = PRAXIS_MARK_BOUNDS;
  const scale = height / markHeight;
  const tx = cx - (x + width / 2) * scale;
  const ty = cy - (y + markHeight / 2) * scale;
  return `<path transform="translate(${tx.toFixed(3)} ${ty.toFixed(3)}) scale(${scale.toFixed(4)})" fill="${fill}" d="${PRAXIS_MARK_PATH}"/>`;
}

const gradient = ([top, bottom]: readonly [string, string], id = "background") =>
  `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop stop-color="${top}"/><stop offset="1" stop-color="${bottom}"/></linearGradient>`;

const svg = (width: number, height: number, inner: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" fill="none">\n  ${inner}\n</svg>\n`;

const png = (source: string) => sharp(Buffer.from(source)).png({ compressionLevel: 9 }).toBuffer();

/** A rounded icon that fills its canvas. The mark grows at favicon sizes so it stays readable. */
const fullIcon = (size: number, colors: Channel["colors"]) =>
  png(
    svg(
      size,
      size,
      `<defs>${gradient(colors)}</defs><rect width="${size}" height="${size}" rx="${size * 0.225}" fill="url(#background)"/>${mark(size / 2, size / 2, size * (size <= 48 ? 0.72 : 0.58))}`,
    ),
  );

/** Classic macOS safe area: an 824px body inset 100px, with only the shadow outside it. */
const macosIcon = (colors: Channel["colors"]) =>
  png(
    svg(
      1024,
      1024,
      `<defs>${gradient(colors)}<filter id="shadow" x="-10%" y="-10%" width="120%" height="125%"><feGaussianBlur stdDeviation="14"/></filter></defs><rect x="100" y="112" width="824" height="824" rx="185" fill="#000" opacity="0.35" filter="url(#shadow)"/><rect x="100" y="100" width="824" height="824" rx="185" fill="url(#background)"/>${mark(512, 512, 478)}`,
    ),
  );

/** What Icon Composer reads when an iOS build compiles the .icon project. */
function writeIconProject(channel: Channel) {
  const composerMark = svg(128, 128, mark(64, 64, 70, "white"));
  write(`${channel.project}/Assets/text.svg`, composerMark);
  write(
    `${channel.project}/Assets/background.svg`,
    svg(
      128,
      128,
      `<defs>${gradient(channel.colors)}</defs><rect width="128" height="128" fill="url(#background)"/>`,
    ),
  );
}

async function writeChannel(channel: Channel) {
  writeIconProject(channel);
  const full = await fullIcon(1024, channel.colors);
  for (const path of channel.full) write(path, full);
  write(channel.macos, await macosIcon(channel.colors));
  for (const [size, path] of Object.entries(channel.web)) {
    write(path, await fullIcon(Number(size), channel.colors));
  }
  const ico = encodePngIco(
    await Promise.all(
      WINDOWS_ICON_SIZES.map(async (size) => ({
        size,
        contents: await fullIcon(size, channel.colors),
      })),
    ),
  );
  for (const path of channel.ico) write(path, ico);
  if (channel.androidBackground !== undefined) {
    const background = `<defs>${gradient(channel.colors)}</defs><rect width="432" height="432" fill="url(#background)"/>`;
    write(channel.androidBackground, await png(svg(432, 432, background)));
  }
}

async function writeAndroidMarks() {
  // Android masks the central 72dp of a 108dp canvas, so the mark stays well inside it.
  const foreground = await png(svg(432, 432, mark(216, 216, 164)));
  for (const path of [
    "apps/mobile/assets/android-icon-foreground.png",
    "apps/mobile/assets/android-icon-mark.png",
    "apps/mobile-nitro/android/app/src/main/res/drawable-nodpi/ic_launcher_foreground.png",
  ]) {
    write(path, foreground);
  }
  write(
    "apps/mobile/assets/android-notification-icon.png",
    await png(svg(96, 96, mark(48, 48, 64))),
  );
}

const WELCOME = "apps/mobile/assets/welcome-motion";
/** The welcome art is stored at three pixels per layout unit. */
const DENSITY = 3;

const welcomeMark = (colors: Channel["colors"]) =>
  png(
    svg(420, 324, `<defs>${gradient(colors, "mark")}</defs>${mark(210, 167, 219, "url(#mark)")}`),
  );

/** One frame of the welcome animation, placed by the same function the app animates with. */
async function welcomeFrame(directory: string, background: string, ms: number): Promise<Buffer> {
  const sources = new Map<string, string>();
  for (const { name } of layers) {
    const file = name === "horizon" ? "horizon.jpg" : `${name}.png`;
    const data = NodeFS.readFileSync(resolve(`${directory}/${file}`)).toString("base64");
    sources.set(name, `data:image/${name === "horizon" ? "jpeg" : "png"};base64,${data}`);
  }
  const images = layers.map((layer) => {
    const frame = motion(layer, ms);
    if (frame.opacity <= 0) return "";
    const cx = layer.width / 2;
    const cy = layer.height / 2;
    const degrees = (frame.rotation * 180) / Math.PI;
    return `<image width="${layer.width}" height="${layer.height}" opacity="${frame.opacity}" transform="translate(${frame.x + cx} ${frame.y + cy}) rotate(${degrees}) scale(${frame.scaleX} ${frame.scaleY}) translate(${-cx} ${-cy})" href="${sources.get(layer.name)}"/>`;
  });
  const scene = svg(
    640 * DENSITY,
    380 * DENSITY,
    `<rect width="100%" height="100%" fill="${background}"/><g transform="scale(${DENSITY})">${images.join("")}</g>`,
  );
  return sharp(Buffer.from(scene), { unlimited: true }).removeAlpha().png().toBuffer();
}

async function writeWelcome() {
  write(`${WELCOME}/mark.png`, await welcomeMark(["#ffffff", "#a9c4f5"]));
  write(`${WELCOME}/light/mark.png`, await welcomeMark(["#2b2f3a", "#0b0c0f"]));
  // The launch splash is frame 0 of the animation that follows it.
  write("apps/mobile/assets/splash/welcome-dark.png", await welcomeFrame(WELCOME, "#000", 0));
  write(
    "apps/mobile/assets/splash/welcome-light.png",
    await welcomeFrame(`${WELCOME}/light`, "#fff", 0),
  );
  const finished = await welcomeFrame(WELCOME, "#000", duration);
  write("apps/mobile/assets/welcome.jpg", await sharp(finished).jpeg({ quality: 88 }).toBuffer());
}

for (const channel of CHANNELS) await writeChannel(channel);
for (const { sourceRelativePath, targetRelativePath } of DEVELOPMENT_PUBLIC_ICON_OVERRIDES) {
  write(targetRelativePath, NodeFS.readFileSync(resolve(sourceRelativePath)));
}
write(
  "apps/mobile-nitro/ios/ReactNitro/AppIcon.icon/Assets/text.svg",
  svg(128, 128, mark(64, 64, 70, "white")),
);
write(
  "assets/prod/logo.svg",
  svg(128, 128, `<rect width="128" height="128" rx="10" fill="black"/>${mark(64, 64, 74)}`),
);
await writeAndroidMarks();
await writeWelcome();
