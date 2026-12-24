import zlib from "node:zlib";
import type { LogoTheme } from "@nightswatch/shared";
import type { LogoImage } from "./resolve.js";

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_PIXELS = 4096 * 4096;

const PNG_BIT_DEPTH_8 = 8;
const PNG_COMPRESSION_DEFLATE = 0;
const PNG_FILTER_METHOD_ADAPTIVE = 0;
const PNG_INTERLACE_NONE = 0;

const PNG_COLOR_TYPE = {
  GRAYSCALE: 0,
  RGB: 2,
  INDEXED: 3,
  GRAYSCALE_ALPHA: 4,
  RGBA: 6,
} as const;

const PNG_FILTER = {
  NONE: 0,
  SUB: 1,
  UP: 2,
  AVERAGE: 3,
  PAETH: 4,
} as const;

const TRANSPARENT_ALPHA_CUTOFF = 240;
const TRANSPARENT_FRACTION_THRESHOLD = 0.05;
const OPAQUE_ALPHA_CUTOFF = 64;

const DARK_BG_RGB = [20, 20, 23] as const;
const DARK_CONTRAST_THRESHOLD = 2.2;
const DARK_LOW_CONTRAST_FRACTION = 0.45;
const LIGHT_BACKING_RGB = [244, 244, 245] as const;

const LIGHT_BG_LUM = 1.0;
const LIGHT_CONTRAST_THRESHOLD = 1.8;
const LIGHT_CHROMA_THRESHOLD = 60;
const LIGHT_VISIBLE_FRACTION = 0.05;
const DARK_BACKING_RGB = [24, 24, 27] as const;

const SRGB_TO_LINEAR = new Float64Array(256);
for (let i = 0; i < 256; i += 1) {
  const s = i / 255;
  SRGB_TO_LINEAR[i] = s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n += 1) {
  let c = n;
  for (let k = 0; k < 8; k += 1) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    c = (CRC_TABLE[(c ^ (bytes[i] ?? 0)) & 0xff] ?? 0) ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function relLum(r: number, g: number, b: number): number {
  return (
    0.2126 * (SRGB_TO_LINEAR[r] ?? 0) +
    0.7152 * (SRGB_TO_LINEAR[g] ?? 0) +
    0.0722 * (SRGB_TO_LINEAR[b] ?? 0)
  );
}

const DARK_BG_LUM = relLum(DARK_BG_RGB[0], DARK_BG_RGB[1], DARK_BG_RGB[2]);

function wcagContrast(l1: number, l2: number): number {
  const hi = l1 > l2 ? l1 : l2;
  const lo = l1 > l2 ? l2 : l1;
  return (hi + 0.05) / (lo + 0.05);
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function bytesPerPixelForColorType(colorType: number): number | null {
  switch (colorType) {
    case PNG_COLOR_TYPE.GRAYSCALE:
      return 1;
    case PNG_COLOR_TYPE.RGB:
      return 3;
    case PNG_COLOR_TYPE.INDEXED:
      return 1;
    case PNG_COLOR_TYPE.GRAYSCALE_ALPHA:
      return 2;
    case PNG_COLOR_TYPE.RGBA:
      return 4;
    default:
      return null;
  }
}

interface DecodedPng {
  width: number;
  height: number;
  rgba: Uint8Array;
}

function decodeTransparentPng(bytes: Buffer): DecodedPng | null {
  if (bytes.length < 33 || !bytes.subarray(0, 8).equals(PNG_SIGNATURE)) {
    return null;
  }

  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = -1;
  let hasIhdr = false;
  let sawIend = false;
  let plte: Buffer | null = null;
  let trns: Buffer | null = null;
  const idatChunks: Buffer[] = [];

  let offset = 8;
  while (offset + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(offset);
    if (length > 0x7fffffff || offset + 12 + length > bytes.length) {
      return null;
    }
    const type = bytes.toString("ascii", offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    offset = dataEnd + 4;

    if (!hasIhdr) {
      if (type !== "IHDR" || length !== 13) {
        return null;
      }
      width = bytes.readUInt32BE(dataStart);
      height = bytes.readUInt32BE(dataStart + 4);
      bitDepth = bytes[dataStart + 8] ?? 0;
      colorType = bytes[dataStart + 9] ?? -1;
      const compression = bytes[dataStart + 10] ?? -1;
      const filterMethod = bytes[dataStart + 11] ?? -1;
      const interlace = bytes[dataStart + 12] ?? -1;
      if (
        width <= 0 ||
        height <= 0 ||
        width * height > MAX_PIXELS ||
        bitDepth !== PNG_BIT_DEPTH_8 ||
        compression !== PNG_COMPRESSION_DEFLATE ||
        filterMethod !== PNG_FILTER_METHOD_ADAPTIVE ||
        interlace !== PNG_INTERLACE_NONE ||
        bytesPerPixelForColorType(colorType) === null
      ) {
        return null;
      }
      hasIhdr = true;
      continue;
    }

    if (type === "PLTE") {
      plte = bytes.subarray(dataStart, dataEnd);
    } else if (type === "tRNS") {
      trns = bytes.subarray(dataStart, dataEnd);
    } else if (type === "IDAT") {
      idatChunks.push(bytes.subarray(dataStart, dataEnd));
    } else if (type === "IEND") {
      sawIend = true;
      break;
    }
  }

  if (!hasIhdr || !sawIend || idatChunks.length === 0) {
    return null;
  }

  if (
    (colorType === PNG_COLOR_TYPE.GRAYSCALE || colorType === PNG_COLOR_TYPE.RGB) &&
    trns === null
  ) {
    return null;
  }

  if (colorType === PNG_COLOR_TYPE.INDEXED) {
    if (plte === null || plte.length < 3 || plte.length > 768 || plte.length % 3 !== 0) {
      return null;
    }
    if (trns === null) {
      return null;
    }
    if (trns.length > plte.length / 3) {
      return null;
    }
  } else if (colorType === PNG_COLOR_TYPE.GRAYSCALE && trns !== null && trns.length < 2) {
    return null;
  } else if (colorType === PNG_COLOR_TYPE.RGB && trns !== null && trns.length < 6) {
    return null;
  }

  const bpp = bytesPerPixelForColorType(colorType);
  if (bpp === null) {
    return null;
  }

  const stride = width * bpp;
  const expectedLength = height * (1 + stride);
  let inflated: Buffer;
  try {
    inflated = zlib.inflateSync(Buffer.concat(idatChunks), { maxOutputLength: expectedLength });
  } catch {
    return null;
  }
  if (inflated.length !== expectedLength) {
    return null;
  }

  const rgba = new Uint8Array(width * height * 4);
  let prevRow = new Uint8Array(stride);
  let currRow = new Uint8Array(stride);

  const trnsGray =
    colorType === PNG_COLOR_TYPE.GRAYSCALE && trns !== null ? trns.readUInt16BE(0) : -1;
  const trnsR = colorType === PNG_COLOR_TYPE.RGB && trns !== null ? trns.readUInt16BE(0) : -1;
  const trnsG = colorType === PNG_COLOR_TYPE.RGB && trns !== null ? trns.readUInt16BE(2) : -1;
  const trnsB = colorType === PNG_COLOR_TYPE.RGB && trns !== null ? trns.readUInt16BE(4) : -1;
  const paletteCount = plte !== null ? plte.length / 3 : 0;

  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (1 + stride);
    const filter = inflated[rowStart] ?? -1;
    const rawStart = rowStart + 1;

    switch (filter) {
      case PNG_FILTER.NONE:
        for (let i = 0; i < stride; i += 1) {
          currRow[i] = inflated[rawStart + i] ?? 0;
        }
        break;
      case PNG_FILTER.SUB:
        for (let i = 0; i < stride; i += 1) {
          const left = i >= bpp ? (currRow[i - bpp] ?? 0) : 0;
          currRow[i] = ((inflated[rawStart + i] ?? 0) + left) & 0xff;
        }
        break;
      case PNG_FILTER.UP:
        for (let i = 0; i < stride; i += 1) {
          const up = prevRow[i] ?? 0;
          currRow[i] = ((inflated[rawStart + i] ?? 0) + up) & 0xff;
        }
        break;
      case PNG_FILTER.AVERAGE:
        for (let i = 0; i < stride; i += 1) {
          const left = i >= bpp ? (currRow[i - bpp] ?? 0) : 0;
          const up = prevRow[i] ?? 0;
          currRow[i] = ((inflated[rawStart + i] ?? 0) + ((left + up) >> 1)) & 0xff;
        }
        break;
      case PNG_FILTER.PAETH:
        for (let i = 0; i < stride; i += 1) {
          const left = i >= bpp ? (currRow[i - bpp] ?? 0) : 0;
          const up = prevRow[i] ?? 0;
          const upLeft = i >= bpp ? (prevRow[i - bpp] ?? 0) : 0;
          currRow[i] = ((inflated[rawStart + i] ?? 0) + paethPredictor(left, up, upLeft)) & 0xff;
        }
        break;
      default:
        return null;
    }

    const outRowStart = y * width * 4;
    if (colorType === PNG_COLOR_TYPE.RGBA) {
      rgba.set(currRow, outRowStart);
    } else if (colorType === PNG_COLOR_TYPE.GRAYSCALE_ALPHA) {
      for (let x = 0; x < width; x += 1) {
        const g = currRow[x * 2] ?? 0;
        const a = currRow[x * 2 + 1] ?? 0;
        const dst = outRowStart + x * 4;
        rgba[dst] = g;
        rgba[dst + 1] = g;
        rgba[dst + 2] = g;
        rgba[dst + 3] = a;
      }
    } else if (colorType === PNG_COLOR_TYPE.INDEXED && plte !== null) {
      for (let x = 0; x < width; x += 1) {
        const idx = currRow[x] ?? 0;
        if (idx >= paletteCount) {
          return null;
        }
        const dst = outRowStart + x * 4;
        rgba[dst] = plte[idx * 3] ?? 0;
        rgba[dst + 1] = plte[idx * 3 + 1] ?? 0;
        rgba[dst + 2] = plte[idx * 3 + 2] ?? 0;
        rgba[dst + 3] = trns !== null && idx < trns.length ? (trns[idx] ?? 255) : 255;
      }
    } else if (colorType === PNG_COLOR_TYPE.RGB) {
      for (let x = 0; x < width; x += 1) {
        const r = currRow[x * 3] ?? 0;
        const g = currRow[x * 3 + 1] ?? 0;
        const b = currRow[x * 3 + 2] ?? 0;
        const dst = outRowStart + x * 4;
        rgba[dst] = r;
        rgba[dst + 1] = g;
        rgba[dst + 2] = b;
        rgba[dst + 3] = r === trnsR && g === trnsG && b === trnsB ? 0 : 255;
      }
    } else {
      for (let x = 0; x < width; x += 1) {
        const g = currRow[x] ?? 0;
        const dst = outRowStart + x * 4;
        rgba[dst] = g;
        rgba[dst + 1] = g;
        rgba[dst + 2] = g;
        rgba[dst + 3] = g === trnsGray ? 0 : 255;
      }
    }

    const swap = prevRow;
    prevRow = currRow;
    currRow = swap;
  }

  return { width, height, rgba };
}

function makeChunk(type: string, data: Buffer): Buffer {
  const chunk = Buffer.allocUnsafe(12 + data.length);
  chunk.writeUInt32BE(data.length, 0);
  chunk.write(type, 4, 4, "ascii");
  data.copy(chunk, 8);
  const checksum = crc32(chunk.subarray(4, 8 + data.length));
  chunk.writeUInt32BE(checksum, 8 + data.length);
  return chunk;
}

function compositeAndEncodeRgbPng(
  width: number,
  height: number,
  rgba: Uint8Array,
  backing: readonly [number, number, number],
): Buffer {
  const [bgR, bgG, bgB] = backing;
  const stride = width * 3;
  const raw = Buffer.allocUnsafe(height * (1 + stride));

  for (let y = 0; y < height; y += 1) {
    const rawRow = y * (1 + stride);
    raw[rawRow] = PNG_FILTER.NONE;
    const srcRow = y * width * 4;
    for (let x = 0; x < width; x += 1) {
      const src = srcRow + x * 4;
      const a = rgba[src + 3] ?? 0;
      const dst = rawRow + 1 + x * 3;
      if (a === 0) {
        raw[dst] = bgR;
        raw[dst + 1] = bgG;
        raw[dst + 2] = bgB;
      } else if (a === 255) {
        raw[dst] = rgba[src] ?? 0;
        raw[dst + 1] = rgba[src + 1] ?? 0;
        raw[dst + 2] = rgba[src + 2] ?? 0;
      } else {
        const alpha = a / 255;
        const inv = 1 - alpha;
        raw[dst] = Math.round((rgba[src] ?? 0) * alpha + bgR * inv);
        raw[dst + 1] = Math.round((rgba[src + 1] ?? 0) * alpha + bgG * inv);
        raw[dst + 2] = Math.round((rgba[src + 2] ?? 0) * alpha + bgB * inv);
      }
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = PNG_BIT_DEPTH_8;
  ihdr[9] = PNG_COLOR_TYPE.RGB;
  ihdr[10] = PNG_COMPRESSION_DEFLATE;
  ihdr[11] = PNG_FILTER_METHOD_ADAPTIVE;
  ihdr[12] = PNG_INTERLACE_NONE;

  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    PNG_SIGNATURE,
    makeChunk("IHDR", ihdr),
    makeChunk("IDAT", idat),
    makeChunk("IEND", Buffer.alloc(0)),
  ]);
}

export function ensureLogoContrast(image: LogoImage, theme: LogoTheme): LogoImage {
  if (image.contentType !== "image/png") {
    return image;
  }
  const decoded = decodeTransparentPng(image.bytes);
  if (decoded === null) {
    return image;
  }

  const { width, height, rgba } = decoded;
  const totalPixels = width * height;
  let transparentCount = 0;
  let opaqueCount = 0;
  let darkLowContrastCount = 0;
  let lightVisibleCount = 0;

  for (let i = 0; i < rgba.length; i += 4) {
    const a = rgba[i + 3] ?? 0;
    if (a < TRANSPARENT_ALPHA_CUTOFF) {
      transparentCount += 1;
    }
    if (a < OPAQUE_ALPHA_CUTOFF) {
      continue;
    }
    opaqueCount += 1;
    const r = rgba[i] ?? 0;
    const g = rgba[i + 1] ?? 0;
    const b = rgba[i + 2] ?? 0;
    const lum = relLum(r, g, b);

    if (theme === "dark") {
      if (wcagContrast(lum, DARK_BG_LUM) < DARK_CONTRAST_THRESHOLD) {
        darkLowContrastCount += 1;
      }
    } else {
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      if (
        wcagContrast(lum, LIGHT_BG_LUM) >= LIGHT_CONTRAST_THRESHOLD ||
        chroma >= LIGHT_CHROMA_THRESHOLD
      ) {
        lightVisibleCount += 1;
      }
    }
  }

  if (transparentCount / totalPixels <= TRANSPARENT_FRACTION_THRESHOLD || opaqueCount === 0) {
    return image;
  }

  if (theme === "dark") {
    if (darkLowContrastCount / opaqueCount >= DARK_LOW_CONTRAST_FRACTION) {
      return {
        contentType: "image/png",
        bytes: compositeAndEncodeRgbPng(width, height, rgba, LIGHT_BACKING_RGB),
      };
    }
    return image;
  }

  if (lightVisibleCount / opaqueCount < LIGHT_VISIBLE_FRACTION) {
    return {
      contentType: "image/png",
      bytes: compositeAndEncodeRgbPng(width, height, rgba, DARK_BACKING_RGB),
    };
  }
  return image;
}
