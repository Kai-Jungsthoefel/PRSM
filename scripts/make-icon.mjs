// Erzeugt resources/icon.ico: dunkle Kachel mit vier farbigen Feldern (= Projekte).
//   node scripts/make-icon.mjs
import { writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SIZES = [16, 24, 32, 48, 64, 256];

const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const BG = hex('#232833');
const BORDER = hex('#3a4252');
const TILES = [hex('#4c8dff'), hex('#3fb96b'), hex('#f08a3c'), hex('#a371f7')];

/** Vorzeichenbehafteter Abstand zu einem abgerundeten Rechteck (negativ = innen). */
function roundRect(px, py, cx, cy, hw, hh, r) {
  const qx = Math.abs(px - cx) - (hw - r);
  const qy = Math.abs(py - cy) - (hh - r);
  const ox = Math.max(qx, 0);
  const oy = Math.max(qy, 0);
  return Math.hypot(ox, oy) + Math.min(Math.max(qx, qy), 0) - r;
}

function shade(x, y) {
  // Hintergrund mit Rand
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

function render(size) {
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
      // BMP-Zeilen stehen auf dem Kopf, Farbreihenfolge BGRA
      const i = ((size - 1 - y) * size + x) * 4;
      if (a > 0) {
        px[i] = Math.round(b / a);
        px[i + 1] = Math.round(gg / a);
        px[i + 2] = Math.round(r / a);
      }
      px[i + 3] = Math.round((a / (SS * SS)) * 255);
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

const images = SIZES.map(render);
const dir = Buffer.alloc(6 + 16 * SIZES.length);
dir.writeUInt16LE(0, 0);
dir.writeUInt16LE(1, 2);
dir.writeUInt16LE(SIZES.length, 4);
let offset = dir.length;
SIZES.forEach((size, i) => {
  const e = 6 + i * 16;
  dir.writeUInt8(size >= 256 ? 0 : size, e);
  dir.writeUInt8(size >= 256 ? 0 : size, e + 1);
  dir.writeUInt16LE(1, e + 4);
  dir.writeUInt16LE(32, e + 6);
  dir.writeUInt32LE(images[i].length, e + 8);
  dir.writeUInt32LE(offset, e + 12);
  offset += images[i].length;
});

const target = join(root, 'resources', 'icon.ico');
writeFileSync(target, Buffer.concat([dir, ...images]));
console.log('geschrieben: ' + target);
