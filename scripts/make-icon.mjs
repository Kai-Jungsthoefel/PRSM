// Creates the app icon: a dark tile with four colored squares (= projects).
//   resources/icon.ico   Windows (window, shortcuts, Explorer menu)
//   resources/icon.png   Linux (window, application menu) and the Dock icon on the Mac
//   resources/icon.icns  macOS, for a future app bundle
//   node scripts/make-icon.mjs
import { writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ICO_SIZES = [16, 24, 32, 48, 64, 256];
/** Entries of the .icns file: type and edge length, each as PNG */
const ICNS_TYPES = [
  ['ic07', 128],
  ['ic08', 256],
  ['ic09', 512],
  ['ic10', 1024],
];

const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const BG = hex('#232833');
const BORDER = hex('#3a4252');
const TILES = [hex('#4c8dff'), hex('#3fb96b'), hex('#f08a3c'), hex('#a371f7')];

/** Signed distance to a rounded rectangle (negative = inside). */
function roundRect(px, py, cx, cy, hw, hh, r) {
  const qx = Math.abs(px - cx) - (hw - r);
  const qy = Math.abs(py - cy) - (hh - r);
  const ox = Math.max(qx, 0);
  const oy = Math.max(qy, 0);
  return Math.hypot(ox, oy) + Math.min(Math.max(qx, qy), 0) - r;
}

function shade(x, y) {
  // background with border
  const dBg = roundRect(x, y, 0.5, 0.5, 0.47, 0.47, 0.2);
  if (dBg > 0) return null;
  let color = dBg > -0.035 ? BORDER : BG;
  const m = 0.2;
  const g = 0.08;
  const t = (1 - 2 * m - g) / 2;
  const centers = [
    [m + t / 2, m + t / 2],
    [m + t + g + t / 2, m + t / 2],
    [m + t / 2, m + t + g + t / 2],
    [m + t + g + t / 2, m + t + g + t / 2],
  ];
  centers.forEach(([cx, cy], i) => {
    if (roundRect(x, y, cx, cy, t / 2, t / 2, 0.07) <= 0) color = TILES[i];
  });
  return color;
}

/** Pixels as RGBA, row by row from the top, with smoothed edges */
function pixels(size) {
  const SS = 4;
  const px = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0;
      let gg = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const c = shade((x + (sx + 0.5) / SS) / size, (y + (sy + 0.5) / SS) / size);
          if (!c) continue;
          r += c[0];
          gg += c[1];
          b += c[2];
          a += 1;
        }
      }
      const i = (y * size + x) * 4;
      if (a > 0) {
        px[i] = Math.round(r / a);
        px[i + 1] = Math.round(gg / a);
        px[i + 2] = Math.round(b / a);
      }
      px[i + 3] = Math.round((a / (SS * SS)) * 255);
    }
  }
  return px;
}

/** One image of the .ico file: BMP without file header, rows from the bottom, colors as BGRA */
function bmp(size) {
  const rgba = pixels(size);
  const px = Buffer.alloc(rgba.length);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const from = (y * size + x) * 4;
      const to = ((size - 1 - y) * size + x) * 4;
      px[to] = rgba[from + 2];
      px[to + 1] = rgba[from + 1];
      px[to + 2] = rgba[from];
      px[to + 3] = rgba[from + 3];
    }
  }
  const maskRow = Math.ceil(size / 32) * 4;
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0);
  header.writeInt32LE(size, 4);
  header.writeInt32LE(size * 2, 8);
  header.writeUInt16LE(1, 12);
  header.writeUInt16LE(32, 14);
  header.writeUInt32LE(px.length + maskRow * size, 20);
  return Buffer.concat([header, px, Buffer.alloc(maskRow * size)]);
}

function ico() {
  const images = ICO_SIZES.map(bmp);
  const dir = Buffer.alloc(6 + 16 * ICO_SIZES.length);
  dir.writeUInt16LE(0, 0);
  dir.writeUInt16LE(1, 2);
  dir.writeUInt16LE(ICO_SIZES.length, 4);
  let offset = dir.length;
  ICO_SIZES.forEach((size, i) => {
    const e = 6 + i * 16;
    dir.writeUInt8(size >= 256 ? 0 : size, e);
    dir.writeUInt8(size >= 256 ? 0 : size, e + 1);
    dir.writeUInt16LE(1, e + 4);
    dir.writeUInt16LE(32, e + 6);
    dir.writeUInt32LE(images[i].length, e + 8);
    dir.writeUInt32LE(offset, e + 12);
    offset += images[i].length;
  });
  return Buffer.concat([dir, ...images]);
}

function png(size) {
  const rgba = pixels(size);
  // every row starts with filter type 0 (none)
  const stride = size * 4 + 1;
  const raw = Buffer.alloc(stride * size);
  for (let y = 0; y < size; y++) rgba.copy(raw, y * stride + 1, y * size * 4, (y + 1) * size * 4);
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bits per channel
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** .icns: header “icns” + length, then per entry type + length + PNG */
function icns() {
  const entries = ICNS_TYPES.map(([type, size]) => {
    const data = png(size);
    const head = Buffer.alloc(8);
    head.write(type, 0, 'ascii');
    head.writeUInt32BE(data.length + 8, 4);
    return Buffer.concat([head, data]);
  });
  const body = Buffer.concat(entries);
  const head = Buffer.alloc(8);
  head.write('icns', 0, 'ascii');
  head.writeUInt32BE(body.length + 8, 4);
  return Buffer.concat([head, body]);
}

for (const [name, data] of [
  ['icon.ico', ico()],
  ['icon.png', png(512)],
  ['icon.icns', icns()],
]) {
  const target = join(root, 'resources', name);
  writeFileSync(target, data);
  console.log('written: ' + target);
}
