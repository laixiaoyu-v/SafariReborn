import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const srcExtDir = path.join(rootDir, 'src/extension');
const corePath = path.join(rootDir, 'src/shared/polyfills-core.js');
const outExtResDir = path.join(rootDir, 'ios/SafariLegacyFixExtension/Resources');
const outAppIconsDir = path.join(
  rootDir,
  'ios/SafariLegacyFix/Assets.xcassets/AppIcon.appiconset'
);

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

// CRC32 table for valid PNG encoding without external dependencies
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  crcTable[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

/**
 * Generates a crisp Safari-blue gradient icon with a white compass/wrench badge in pure Node.js
 * `opaque = true` outputs RGB (colorType 2, required by iOS AppIcon without alpha channel)
 */
function generateIconPng(size, opaque = false) {
  const bytesPerPixel = opaque ? 3 : 4;
  const stride = size * bytesPerPixel + 1;
  const raw = Buffer.alloc(stride * size);

  const cx = (size - 1) / 2;
  const cy = (size - 1) / 2;
  const radius = size * 0.34;
  const ringInner = size * 0.27;

  for (let y = 0; y < size; y++) {
    const rowOffset = y * stride;
    raw[rowOffset] = 0; // filter type 0 (None)
    const tY = y / Math.max(1, size - 1);

    for (let x = 0; x < size; x++) {
      const pxOffset = rowOffset + 1 + x * bytesPerPixel;
      // iOS Safari gradient: top #199BFF -> bottom #0058E6
      let r = Math.round(25 * (1 - tY) + 0 * tY);
      let g = Math.round(155 * (1 - tY) + 88 * tY);
      let b = Math.round(255 * (1 - tY) + 230 * tY);
      let a = 255;

      const dx = x - cx;
      const dy = y - cy;
      const dist = Math.hypot(dx, dy);

      // Rounded rect mask for transparent extension icons
      if (!opaque) {
        const corner = size * 0.22;
        const qx = Math.abs(dx) - (size / 2 - corner);
        const qy = Math.abs(dy) - (size / 2 - corner);
        const outsideDist =
          Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - corner;
        if (outsideDist > 0.5) {
          a = 0;
        } else if (outsideDist > -0.5) {
          a = Math.round((0.5 - outsideDist) * 255);
        }
      }

      // White compass ring + diagonal needle
      const onRing = dist <= radius && dist >= ringInner;
      const rotMain = (dx + dy) / Math.SQRT2;
      const rotPerp = (dx - dy) / Math.SQRT2;
      const onNeedle = Math.abs(rotPerp) <= size * 0.048 && Math.abs(rotMain) <= size * 0.23;

      if (a > 0 && (onRing || onNeedle)) {
        if (onNeedle && rotMain > 0) {
          // Warm coral-orange north needle tip
          r = 255;
          g = 92;
          b = 77;
        } else {
          r = 255;
          g = 255;
          b = 255;
        }
      }

      raw[pxOffset] = r;
      raw[pxOffset + 1] = g;
      raw[pxOffset + 2] = b;
      if (!opaque) {
        raw[pxOffset + 3] = a;
      }
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = opaque ? 2 : 6; // RGB vs RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = zlib.deflateSync(raw, { level: 9 });
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

function copyStaticFiles() {
  ensureDir(outExtResDir);
  ensureDir(path.join(outExtResDir, 'images'));
  ensureDir(path.join(outExtResDir, '_locales/zh_CN'));
  ensureDir(path.join(outExtResDir, '_locales/en'));

  const coreSource = fs.readFileSync(corePath, 'utf8');

  // 1. Build standalone `polyfills-main.js` for CSP fallback (`web_accessible_resources`)
  const cspFallbackSource = `(function(){
  try {
    var raw = document.documentElement && document.documentElement.getAttribute('data-slf-cfg');
    if (raw) window.__SAFARI_LEGACY_FIX_CONFIG__ = JSON.parse(raw);
  } catch (_) {}
})();\n${coreSource}`;
  fs.writeFileSync(path.join(outExtResDir, 'polyfills-main.js'), cspFallbackSource, 'utf8');

  // 2. Build `content-start.js` with embedded core polyfill string for zero-latency synchronous injection
  const contentTemplate = fs.readFileSync(
    path.join(srcExtDir, 'content-start.template.js'),
    'utf8'
  );
  // Escape `</script` so inline HTML parser can never prematurely close the script tag
  const safeEmbeddedJson = JSON.stringify(coreSource).replace(/<\/script/gi, '<\\/script');
  const builtContentStart = contentTemplate.replace(
    '__CORE_POLYFILL_SOURCE_JSON__',
    safeEmbeddedJson
  );
  fs.writeFileSync(path.join(outExtResDir, 'content-start.js'), builtContentStart, 'utf8');

  // 3. Copy extension static files
  const directFiles = [
    'manifest.json',
    'background.js',
    'popup.html',
    'popup.css',
    'popup.js',
    '_locales/zh_CN/messages.json',
    '_locales/en/messages.json'
  ];
  for (const rel of directFiles) {
    fs.copyFileSync(path.join(srcExtDir, rel), path.join(outExtResDir, rel));
  }

  // 4. Generate extension icons
  for (const sz of [48, 96, 128, 256, 512]) {
    fs.writeFileSync(path.join(outExtResDir, `images/icon-${sz}.png`), generateIconPng(sz, false));
  }

  // 5. Generate iOS Host App Icons (opaque RGB PNGs required by Apple AppIcon asset catalog)
  ensureDir(outAppIconsDir);
  const appIconSpecs = [
    { name: 'AppIcon-60@2x.png', size: 120 },
    { name: 'AppIcon-60@3x.png', size: 180 },
    { name: 'AppIcon-76@2x.png', size: 152 },
    { name: 'AppIcon-83.5@2x.png', size: 167 },
    { name: 'AppIcon-1024.png', size: 1024 }
  ];
  for (const spec of appIconSpecs) {
    fs.writeFileSync(path.join(outAppIconsDir, spec.name), generateIconPng(spec.size, true));
  }

  const contentsJson = {
    images: [
      { idiom: 'iphone', scale: '2x', size: '60x60', filename: 'AppIcon-60@2x.png' },
      { idiom: 'iphone', scale: '3x', size: '60x60', filename: 'AppIcon-60@3x.png' },
      { idiom: 'ipad', scale: '2x', size: '76x76', filename: 'AppIcon-76@2x.png' },
      { idiom: 'ipad', scale: '2x', size: '83.5x83.5', filename: 'AppIcon-83.5@2x.png' },
      { idiom: 'ios-marketing', scale: '1x', size: '1024x1024', filename: 'AppIcon-1024.png' }
    ],
    info: { author: 'xcode', version: 1 }
  };
  fs.writeFileSync(
    path.join(outAppIconsDir, 'Contents.json'),
    JSON.stringify(contentsJson, null, 2),
    'utf8'
  );

  console.log('[build:ext] Built Safari Web Extension resources & iOS AppIcon assets.');
}

copyStaticFiles();
