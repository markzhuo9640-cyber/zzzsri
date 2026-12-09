/**
 * Generate PWA icons (pure Node, zero deps): indigo rounded square + white
 * paper-plane polygon, rasterized with point-in-triangle tests, PNG via zlib.
 *   node apps/pwa-web/scripts/gen-icons.mjs
 */
import * as fs from "node:fs";
import * as path from "node:path";
import * as zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../public/icons");
fs.mkdirSync(OUT, { recursive: true });

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function png(size, pixel) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0; // filter none
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = pixel(x, y, size);
      const o = y * (size * 4 + 1) + 1 + x * 4;
      raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = a;
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function inTri(px, py, [ax, ay], [bx, by], [cx, cy]) {
  const s = (ax - cx) * (py - cy) - (ay - cy) * (px - cx);
  const t = (bx - ax) * (py - ay) - (by - ay) * (px - ax);
  const u = (cx - bx) * (py - by) - (cy - by) * (px - bx);
  return (s >= 0 && t >= 0 && u >= 0) || (s <= 0 && t <= 0 && u <= 0);
}

function pixel(x, y, size) {
  const s = size;
  // rounded-square background
  const r = s * 0.22;
  const dx = Math.max(r - x, x - (s - r), 0);
  const dy = Math.max(r - y, y - (s - r), 0);
  if (dx * dx + dy * dy > r * r) return [0, 0, 0, 0];
  // indigo gradient
  const t = y / s;
  const bg = [Math.round(79 + 20 * t), Math.round(70 + 10 * t), Math.round(229 - 20 * t), 255];
  // paper plane: nose right-up, tail left, fold bottom (normalized coords)
  const P = ([nx, ny]) => [nx * s, ny * s];
  const nose = P([0.82, 0.24]);
  const tailTop = P([0.16, 0.5]);
  const mid = P([0.42, 0.58]);
  const tailBottom = P([0.24, 0.78]);
  const keel = P([0.42, 0.66]);
  if (inTri(x, y, nose, tailTop, mid)) return [255, 255, 255, 255];
  if (inTri(x, y, nose, mid, tailBottom)) return [235, 238, 255, 255];
  if (inTri(x, y, mid, keel, tailBottom)) return [200, 206, 245, 255];
  return bg;
}

for (const size of [192, 512, 180]) {
  const name = size === 180 ? "apple-touch-icon.png" : `icon-${size}.png`;
  fs.writeFileSync(path.join(OUT, name), png(size, pixel));
  console.log(`wrote ${name} (${size}x${size})`);
}