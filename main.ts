// u-mfnakmal-cutest-cat-picture-showdown-f9f5e429: Cutest Cat Picture Showdown
// make.fun entry (program/v1, Node 22).
// The program draws one square PNG of the cutest cat — an orange tabby
// sitting with a yarn ball — and writes it to /output/entry.png
// (gate: whole PNG/JPEG, <=1 MiB, <=1024x1024). The picture is drawn from
// scratch with a small software rasterizer and a hand-rolled PNG encoder:
// no assets, no network, no clock, no randomness. Deterministic: the same
// bytes on every run.
import { mkdirSync, writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

const W = 768;
const H = 768;

// ---- pixel buffer (RGBA) ----
const px = new Uint8Array(W * H * 4);

type RGBA = [number, number, number, number]; // r, g, b, alpha 0..255

function blend(i: number, c: RGBA): void {
  const a = c[3] / 255;
  if (a <= 0) return;
  if (a >= 1) {
    px[i] = c[0];
    px[i + 1] = c[1];
    px[i + 2] = c[2];
    px[i + 3] = 255;
    return;
  }
  const inv = 1 - a;
  px[i] = Math.round(c[0] * a + px[i] * inv);
  px[i + 1] = Math.round(c[1] * a + px[i + 1] * inv);
  px[i + 2] = Math.round(c[2] * a + px[i + 2] * inv);
  px[i + 3] = 255;
}

function setPx(x: number, y: number, c: RGBA): void {
  if (x < 0 || y < 0 || x >= W || y >= H) return;
  blend((y * W + x) * 4, c);
}

// Fill the set of pixels inside a bounding box that satisfy `inside(x, y)`.
function fillBox(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  c: RGBA,
  inside: (x: number, y: number) => boolean,
): void {
  const ax0 = Math.max(0, Math.floor(x0));
  const ay0 = Math.max(0, Math.floor(y0));
  const ax1 = Math.min(W - 1, Math.ceil(x1));
  const ay1 = Math.min(H - 1, Math.ceil(y1));
  for (let y = ay0; y <= ay1; y++) {
    for (let x = ax0; x <= ax1; x++) {
      if (inside(x + 0.5, y + 0.5)) setPx(x, y, c);
    }
  }
}

function fillRect(x0: number, y0: number, x1: number, y1: number, c: RGBA): void {
  fillBox(x0, y0, x1, y1, c, () => true);
}

function fillCircle(cx: number, cy: number, r: number, c: RGBA): void {
  fillBox(cx - r, cy - r, cx + r, cy + r, c, (x, y) => {
    const dx = x - cx;
    const dy = y - cy;
    return dx * dx + dy * dy <= r * r;
  });
}

function fillEllipse(cx: number, cy: number, rx: number, ry: number, c: RGBA): void {
  fillBox(cx - rx, cy - ry, cx + rx, cy + ry, c, (x, y) => {
    const dx = (x - cx) / rx;
    const dy = (y - cy) / ry;
    return dx * dx + dy * dy <= 1;
  });
}

function fillRoundedRect(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  r: number,
  c: RGBA,
): void {
  fillBox(x0, y0, x1, y1, c, (x, y) => {
    const cx = Math.min(Math.max(x, x0 + r), x1 - r);
    const cy = Math.min(Math.max(y, y0 + r), y1 - r);
    const dx = x - cx;
    const dy = y - cy;
    return dx * dx + dy * dy <= r * r;
  });
}

function fillTriangle(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  c: RGBA,
): void {
  const minX = Math.min(x0, x1, x2);
  const maxX = Math.max(x0, x1, x2);
  const minY = Math.min(y0, y1, y2);
  const maxY = Math.max(y0, y1, y2);
  fillBox(minX, minY, maxX, maxY, c, (x, y) => {
    const d0 = (x - x1) * (y0 - y1) - (y - y1) * (x0 - x1);
    const d1 = (x - x2) * (y1 - y2) - (y - y2) * (x1 - x2);
    const d2 = (x - x0) * (y2 - y0) - (y - y0) * (x2 - x0);
    const neg = d0 < 0 || d1 < 0 || d2 < 0;
    const pos = d0 > 0 || d1 > 0 || d2 > 0;
    return !(neg && pos);
  });
}

// Capsule (thick line segment) from (x0,y0) to (x1,y1) with radius r.
function stroke(x0: number, y0: number, x1: number, y1: number, r: number, c: RGBA): void {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len2 = dx * dx + dy * dy;
  const pad = r + 1;
  fillBox(
    Math.min(x0, x1) - pad,
    Math.min(y0, y1) - pad,
    Math.max(x0, x1) + pad,
    Math.max(y0, y1) + pad,
    c,
    (x, y) => {
      let t = len2 === 0 ? 0 : ((x - x0) * dx + (y - y0) * dy) / len2;
      t = Math.max(0, Math.min(1, t));
      const px2 = x0 + t * dx;
      const py2 = y0 + t * dy;
      const ddx = x - px2;
      const ddy = y - py2;
      return ddx * ddx + ddy * ddy <= r * r;
    },
  );
}

// Arc stroke: points on a circle of radius r around (cx,cy), angle in degrees,
// only where angleDeg is between a0 and a1 (going clockwise, y down).
function arcStroke(
  cx: number,
  cy: number,
  r: number,
  a0: number,
  a1: number,
  thick: number,
  c: RGBA,
): void {
  const pad = r + thick;
  fillBox(cx - pad, cy - pad, cx + pad, cy + pad, c, (x, y) => {
    const dx = x - cx;
    const dy = y - cy;
    const d = Math.sqrt(dx * dx + dy * dy);
    if (Math.abs(d - r) > thick / 2) return false;
    let ang = (Math.atan2(dy, dx) * 180) / Math.PI;
    if (ang < 0) ang += 360;
    return ang >= a0 && ang <= a1;
  });
}

// ---- palette ----
const CREAM: RGBA = [255, 244, 224, 255];
const SUN: RGBA = [255, 205, 100, 255];
const SHADOW: RGBA = [120, 80, 40, 32];
const ORANGE: RGBA = [235, 135, 55, 255];
const ORANGE_DARK: RGBA = [200, 100, 40, 255];
const BELLY: RGBA = [255, 230, 195, 255];
const INK: RGBA = [40, 30, 25, 255];
const WHITE: RGBA = [255, 255, 255, 255];
const BLUSH: RGBA = [255, 160, 160, 180];
const PINK: RGBA = [255, 130, 150, 255];
const PINK_DARK: RGBA = [235, 110, 135, 255];
const GREEN: RGBA = [110, 170, 95, 255];
const RED: RGBA = [230, 80, 90, 255];
const RED_DARK: RGBA = [200, 55, 65, 255];
const WHISKER: RGBA = [90, 60, 40, 160];
const HEART: RGBA = [255, 150, 165, 255];

// ---- background ----
fillRect(0, 0, W, H, CREAM);
// soft sun glow, top-left
for (let i = 5; i >= 1; i--) {
  fillCircle(96, 92, 40 + i * 30, [255, 225, 150, 26]);
}
fillCircle(96, 92, 44, SUN);
// little hearts
function heart(cx: number, cy: number, s: number, c: RGBA): void {
  fillCircle(cx - 7 * s, cy - 4 * s, 8 * s, c);
  fillCircle(cx + 7 * s, cy - 4 * s, 8 * s, c);
  fillTriangle(cx - 15 * s, cy, cx + 15 * s, cy, cx, cy + 16 * s, c);
}
heart(660, 150, 1, HEART);
heart(120, 420, 0.8, HEART);
heart(680, 420, 0.7, HEART);
// little stars
function star4(cx: number, cy: number, r: number, c: RGBA): void {
  fillEllipse(cx, cy, r * 0.32, r, c);
  fillEllipse(cx, cy, r, r * 0.32, c);
}
star4(620, 300, 11, [255, 200, 60, 255]);
star4(140, 250, 10, [255, 200, 60, 255]);
star4(690, 560, 9, [255, 200, 60, 255]);

// ground shadow
fillEllipse(384, 648, 220, 30, SHADOW);

// ---- tail, curled around the right side ----
arcStroke(516, 566, 78, -80, 100, 26, ORANGE);
arcStroke(516, 566, 78, -40, 20, 26, ORANGE_DARK);
fillCircle(566, 500, 13, ORANGE);

// ---- body ----
fillRoundedRect(264, 400, 504, 640, 80, ORANGE);
// belly patch
fillRoundedRect(304, 500, 464, 636, 40, BELLY);
// body stripes
stroke(288, 470, 322, 470, 5, ORANGE_DARK);
stroke(446, 470, 480, 470, 5, ORANGE_DARK);
stroke(292, 500, 324, 500, 5, ORANGE_DARK);
stroke(444, 500, 476, 500, 5, ORANGE_DARK);

// ---- head ----
fillCircle(384, 296, 118, ORANGE);
// ears
fillTriangle(296, 224, 328, 118, 382, 202, ORANGE);
fillTriangle(472, 224, 440, 118, 386, 202, ORANGE);
fillTriangle(312, 206, 330, 138, 366, 192, PINK);
fillTriangle(456, 206, 438, 138, 402, 192, PINK);
// forehead stripes
stroke(350, 188, 350, 228, 5, ORANGE_DARK);
stroke(384, 180, 384, 222, 5, ORANGE_DARK);
stroke(418, 188, 418, 228, 5, ORANGE_DARK);

// ---- face ----
// eyes
fillEllipse(330, 300, 30, 38, WHITE);
fillEllipse(438, 300, 30, 38, WHITE);
fillCircle(330, 306, 18, GREEN);
fillCircle(438, 306, 18, GREEN);
fillCircle(330, 308, 8, INK);
fillCircle(438, 308, 8, INK);
fillCircle(336, 298, 5, WHITE);
fillCircle(444, 298, 5, WHITE);
// blush
fillEllipse(296, 362, 20, 12, BLUSH);
fillEllipse(472, 362, 20, 12, BLUSH);
// nose
fillTriangle(372, 344, 396, 344, 384, 360, PINK_DARK);
// smile (lower arc, 20..160 degrees)
arcStroke(384, 354, 24, 20, 160, 5, INK);
// whiskers
stroke(300, 340, 228, 328, 2, WHISKER);
stroke(300, 356, 230, 360, 2, WHISKER);
stroke(300, 372, 234, 388, 2, WHISKER);
stroke(468, 340, 540, 328, 2, WHISKER);
stroke(468, 356, 538, 360, 2, WHISKER);
stroke(468, 372, 534, 388, 2, WHISKER);

// ---- front paws ----
fillEllipse(330, 628, 36, 18, ORANGE);
fillEllipse(438, 628, 36, 18, ORANGE);
stroke(330, 620, 330, 640, 2, ORANGE_DARK);
stroke(438, 620, 438, 640, 2, ORANGE_DARK);

// ---- yarn ball ----
fillCircle(622, 612, 42, RED);
arcStroke(622, 612, 30, 10, 120, 5, RED_DARK);
arcStroke(622, 612, 18, 190, 300, 5, RED_DARK);
arcStroke(622, 612, 38, 200, 280, 4, RED_DARK);
// loose thread to the paw
stroke(584, 622, 500, 640, 3, RED_DARK);

// ---- PNG encoder (RGBA, non-interlaced) ----
const CRC_TABLE = new Int32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c;
}
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "ascii");
  data.copy(out, 8);
  out.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, "ascii"), data])), 8 + data.length);
  return out;
}

const raw = Buffer.alloc(H * (1 + W * 4));
for (let y = 0; y < H; y++) {
  raw[y * (1 + W * 4)] = 0; // filter: none
  Buffer.from(px.buffer, y * W * 4, W * 4).copy(raw, y * (1 + W * 4) + 1);
}
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(W, 0);
ihdr.writeUInt32BE(H, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 6; // color type RGBA
ihdr[10] = 0;
ihdr[11] = 0;
ihdr[12] = 0;

const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk("IHDR", ihdr),
  chunk("IDAT", deflateSync(raw, { level: 9 })),
  chunk("IEND", Buffer.alloc(0)),
]);

// Gate: the output must be a valid PNG within the 1 MiB cap; fail fast otherwise.
if (png.length > 1024 * 1024) {
  console.error(`entry.png is ${png.length} bytes, over the 1 MiB gate`);
  process.exit(1);
}
if (png[0] !== 0x89 || png[1] !== 0x50 || png[2] !== 0x4e || png[3] !== 0x47) {
  console.error("entry.png does not start with the PNG signature");
  process.exit(1);
}

// Self-check: the IHDR dimensions must match the canvas.
if (ihdr.readUInt32BE(0) !== W || ihdr.readUInt32BE(4) !== H) {
  console.error("IHDR dimensions do not match the canvas");
  process.exit(1);
}

const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
mkdirSync(outDir, { recursive: true });
writeFileSync(`${outDir}/entry.png`, png);
