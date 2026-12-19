/**
 * 纯 Node.js 零外部依赖高清 Nub Windows 应用图标生成器（256x256 PNG 封装为标准 ICO）
 * 绘制立体翡翠暗金圆角底座 + 居中锐利发光字母「N」标志
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(__dirname, '../assets');
fs.mkdirSync(outDir, { recursive: true });

const W = 256;
const H = 256;
const pixels = Buffer.alloc(W * H * 4);

function setPx(x, y, r, g, b, a = 255) {
  if (x < 0 || y < 0 || x >= W || y >= H) return;
  const idx = (y * W + x) * 4;
  pixels[idx] = r;
  pixels[idx + 1] = g;
  pixels[idx + 2] = b;
  pixels[idx + 3] = a;
}

function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  let t = len2 === 0 ? 0 : ((px - x1) * dx + (py - y1) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  const projX = x1 + t * dx;
  const projY = y1 + t * dy;
  return Math.hypot(px - projX, py - projY);
}

// 渲染 256x256 圆角卡片 + 立体发光字母 N
const pad = 16;
const radius = 56;
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    // 圆角矩形距离场
    const cx = Math.max(pad + radius, Math.min(W - pad - radius, x));
    const cy = Math.max(pad + radius, Math.min(H - pad - radius, y));
    const dEdge = Math.hypot(x - cx, y - cy) - radius;
    if (dEdge > 1) {
      setPx(x, y, 0, 0, 0, 0);
      continue;
    }
    const alpha = dEdge <= 0 ? 255 : Math.round((1 - dEdge) * 255);

    // 深邃翡翠科技渐变底色 + 左上高光
    const t = (x + y) / (W + H);
    let r = Math.round(14 + (1 - t) * 24);
    let g = Math.round(52 + (1 - t) * 76);
    let b = Math.round(44 + (1 - t) * 52);

    // 内高光细边框
    if (dEdge > -4.2 && dEdge <= 0) {
      r = Math.min(255, r + 60);
      g = Math.min(255, g + 115);
      b = Math.min(255, b + 82);
    }

    // 立体大写字母 N 的三段笔画（左竖、对角斜梁、右竖）
    const dLeft = distToSegment(x, y, 76, 66, 76, 190);
    const dRight = distToSegment(x, y, 180, 66, 180, 190);
    const dDiag = distToSegment(x, y, 78, 68, 178, 188);

    const strokeR = 17.5;
    if (dDiag < strokeR) {
      // 中央斜梁采用霓虹薄荷金光色
      r = 118;
      g = 242;
      b = 194;
    }
    if (dLeft < strokeR || dRight < strokeR) {
      // 左右双立柱采用高纯净陶瓷白
      r = 246;
      g = 252;
      b = 249;
    }

    // 右下能量核心点
    const dGem = Math.hypot(x - 180, y - 188);
    if (dGem < 11) {
      r = 248;
      g = 213;
      b = 126;
    }

    setPx(x, y, r, g, b, alpha);
  }
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(w, h, rgba) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    const rowStart = y * (w * 4 + 1);
    raw[rowStart] = 0;
    rgba.copy(raw, rowStart + 1, y * w * 4, (y + 1) * w * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

const pngBuf = encodePng(W, H, pixels);
fs.writeFileSync(path.join(outDir, 'icon.png'), pngBuf);

// 标准 Vista+ ICO 容器封装 256x256 PNG
const icoHeader = Buffer.alloc(6 + 16);
icoHeader.writeUInt16LE(0, 0); // reserved
icoHeader.writeUInt16LE(1, 2); // type = 1 (ICO)
icoHeader.writeUInt16LE(1, 4); // image count = 1
icoHeader[6] = 0; // 0 表示 256px
icoHeader[7] = 0; // 0 表示 256px
icoHeader[8] = 0; // palette
icoHeader[9] = 0; // reserved
icoHeader.writeUInt16LE(1, 10); // color planes
icoHeader.writeUInt16LE(32, 12); // bpp
icoHeader.writeUInt32LE(pngBuf.length, 14); // bytes
icoHeader.writeUInt32LE(22, 18); // offset

fs.writeFileSync(path.join(outDir, 'icon.ico'), Buffer.concat([icoHeader, pngBuf]));
console.log('[Nub Icon] 已生成高清 icon.png 与 icon.ico ->', outDir);
