import zlib from "node:zlib";
import { describe, expect, it } from "vitest";
import { ensureLogoContrast } from "./contrast.js";

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    c ^= bytes[i] ?? 0;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 4, "ascii");
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

function encodePng(options: {
  width: number;
  height: number;
  colorType: number;
  bitDepth?: number;
  interlace?: number;
  plte?: Buffer;
  trns?: Buffer;
  rawRows: Buffer;
}): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(options.width, 0);
  ihdr.writeUInt32BE(options.height, 4);
  ihdr[8] = options.bitDepth ?? 8;
  ihdr[9] = options.colorType;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = options.interlace ?? 0;

  const chunks: Buffer[] = [PNG_SIG, pngChunk("IHDR", ihdr)];
  if (options.plte) chunks.push(pngChunk("PLTE", options.plte));
  if (options.trns) chunks.push(pngChunk("tRNS", options.trns));
  chunks.push(pngChunk("IDAT", zlib.deflateSync(options.rawRows)));
  chunks.push(pngChunk("IEND", Buffer.alloc(0)));
  return Buffer.concat(chunks);
}

type Rgba = readonly [number, number, number, number];

function makeRgbaPng(
  width: number,
  height: number,
  pixelAt: (x: number, y: number) => Rgba,
  filterType: 0 | 1 | 2 | 3 | 4 = 0,
): Buffer {
  const stride = width * 4;
  const rows = Array.from({ length: height }, (_, y) => {
    const row = new Uint8Array(stride);
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, a] = pixelAt(x, y);
      row[x * 4] = r;
      row[x * 4 + 1] = g;
      row[x * 4 + 2] = b;
      row[x * 4 + 3] = a;
    }
    return row;
  });

  const paeth = (a: number, b: number, c: number) => {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    if (pa <= pb && pa <= pc) return a;
    if (pb <= pc) return b;
    return c;
  };

  const rawRows = Buffer.alloc(height * (1 + stride));
  for (let y = 0; y < height; y += 1) {
    const curr = rows[y] ?? new Uint8Array(stride);
    const prev = y > 0 ? (rows[y - 1] ?? new Uint8Array(stride)) : new Uint8Array(stride);
    const dst = y * (1 + stride);
    rawRows[dst] = filterType;
    for (let i = 0; i < stride; i += 1) {
      const val = curr[i] ?? 0;
      const left = i >= 4 ? (curr[i - 4] ?? 0) : 0;
      const up = prev[i] ?? 0;
      const upLeft = i >= 4 ? (prev[i - 4] ?? 0) : 0;
      const pred =
        filterType === 0
          ? 0
          : filterType === 1
            ? left
            : filterType === 2
              ? up
              : filterType === 3
                ? (left + up) >> 1
                : paeth(left, up, upLeft);
      rawRows[dst + 1 + i] = (val - pred) & 0xff;
    }
  }

  return encodePng({ width, height, colorType: 6, rawRows });
}

function makeOpaqueRgbPng(width: number, height: number, r: number, g: number, b: number): Buffer {
  const stride = width * 3;
  const rawRows = Buffer.alloc(height * (1 + stride));
  for (let y = 0; y < height; y += 1) {
    const dst = y * (1 + stride);
    rawRows[dst] = 0;
    for (let x = 0; x < width; x += 1) {
      rawRows[dst + 1 + x * 3] = r;
      rawRows[dst + 1 + x * 3 + 1] = g;
      rawRows[dst + 1 + x * 3 + 2] = b;
    }
  }
  return encodePng({ width, height, colorType: 2, rawRows });
}

function readRgbPng(bytes: Buffer): {
  width: number;
  height: number;
  colorType: number;
  pixel(x: number, y: number): [number, number, number];
} {
  expect(bytes.subarray(0, 8).equals(PNG_SIG)).toBe(true);
  let width = 0;
  let height = 0;
  let colorType = -1;
  const idat: Buffer[] = [];
  let offset = 8;
  while (offset + 12 <= bytes.length) {
    const len = bytes.readUInt32BE(offset);
    const type = bytes.toString("ascii", offset + 4, offset + 8);
    const data = bytes.subarray(offset + 8, offset + 8 + len);
    const expectedCrc = crc32(bytes.subarray(offset + 4, offset + 8 + len));
    expect(bytes.readUInt32BE(offset + 8 + len)).toBe(expectedCrc);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      colorType = data[9] ?? -1;
    } else if (type === "IDAT") {
      idat.push(data);
    } else if (type === "IEND") {
      break;
    }
    offset += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * 3;
  return {
    width,
    height,
    colorType,
    pixel(x: number, y: number) {
      const idx = y * (1 + stride) + 1 + x * 3;
      return [raw[idx] ?? 0, raw[idx + 1] ?? 0, raw[idx + 2] ?? 0];
    },
  };
}

describe("ensureLogoContrast", () => {
  it("composites a dark transparent PNG onto #f4f4f5 in dark mode and leaves it untouched in light mode", () => {
    const png = makeRgbaPng(10, 10, (x, y) =>
      x >= 3 && x < 7 && y >= 3 && y < 7 ? [10, 10, 12, 255] : [0, 0, 0, 0],
    );
    const input = { contentType: "image/png", bytes: png };

    const light = ensureLogoContrast(input, "light");
    expect(light).toBe(input);

    const dark = ensureLogoContrast(input, "dark");
    expect(dark.bytes).not.toEqual(png);
    const decoded = readRgbPng(dark.bytes);
    expect(decoded.width).toBe(10);
    expect(decoded.height).toBe(10);
    expect(decoded.colorType).toBe(2);
    expect(decoded.pixel(0, 0)).toEqual([244, 244, 245]);
    expect(decoded.pixel(5, 5)).toEqual([10, 10, 12]);
  });

  it("leaves a pure white transparent PNG untouched in dark mode and composites it onto #18181b in light mode", () => {
    const png = makeRgbaPng(10, 10, (x, y) =>
      x >= 2 && x < 8 && y >= 2 && y < 8 ? [255, 255, 255, 255] : [0, 0, 0, 0],
    );
    const input = { contentType: "image/png", bytes: png };

    const dark = ensureLogoContrast(input, "dark");
    expect(dark).toBe(input);

    const light = ensureLogoContrast(input, "light");
    expect(light.bytes).not.toEqual(png);
    const decoded = readRgbPng(light.bytes);
    expect(decoded.colorType).toBe(2);
    expect(decoded.pixel(0, 0)).toEqual([24, 24, 27]);
    expect(decoded.pixel(5, 5)).toEqual([255, 255, 255]);
  });

  it("composites a two-tone blue + black PNG onto #f4f4f5 in dark mode and leaves it untouched in light mode", () => {
    const png = makeRgbaPng(10, 10, (x, y) => {
      if (x < 2 || x >= 8 || y < 2 || y >= 8) return [0, 0, 0, 0];
      return x < 5 ? [37, 99, 235, 255] : [0, 0, 0, 255];
    });
    const input = { contentType: "image/png", bytes: png };

    expect(ensureLogoContrast(input, "light")).toBe(input);

    const dark = ensureLogoContrast(input, "dark");
    expect(dark.bytes).not.toEqual(png);
    const decoded = readRgbPng(dark.bytes);
    expect(decoded.pixel(0, 0)).toEqual([244, 244, 245]);
    expect(decoded.pixel(3, 5)).toEqual([37, 99, 235]);
    expect(decoded.pixel(6, 5)).toEqual([0, 0, 0]);
  });

  it("leaves a white badge with a dark inner mark and a bright cyan transparent PNG untouched in light mode", () => {
    const whiteBadgeWithDarkMark = makeRgbaPng(10, 10, (x, y) => {
      if ((x === 0 || x === 9) && (y === 0 || y === 9)) return [0, 0, 0, 0];
      if (x === 0 || x === 9) return [0, 0, 0, 0];
      if (x >= 4 && x <= 5 && y >= 3 && y <= 6) return [18, 18, 20, 255];
      return [255, 255, 255, 255];
    });
    const badgeInput = { contentType: "image/png", bytes: whiteBadgeWithDarkMark };
    expect(ensureLogoContrast(badgeInput, "light")).toBe(badgeInput);

    const brightCyan = makeRgbaPng(10, 10, (x, y) =>
      x >= 2 && x < 8 && y >= 2 && y < 8 ? [0, 230, 255, 255] : [0, 0, 0, 0],
    );
    const cyanInput = { contentType: "image/png", bytes: brightCyan };
    expect(ensureLogoContrast(cyanInput, "light")).toBe(cyanInput);
  });

  it("leaves an opaque RGB PNG untouched in both modes", () => {
    const opaqueBlack = makeOpaqueRgbPng(8, 8, 5, 5, 5);
    const opaqueWhite = makeOpaqueRgbPng(8, 8, 255, 255, 255);
    const blackInput = { contentType: "image/png", bytes: opaqueBlack };
    const whiteInput = { contentType: "image/png", bytes: opaqueWhite };

    expect(ensureLogoContrast(blackInput, "dark")).toBe(blackInput);
    expect(ensureLogoContrast(blackInput, "light")).toBe(blackInput);
    expect(ensureLogoContrast(whiteInput, "dark")).toBe(whiteInput);
    expect(ensureLogoContrast(whiteInput, "light")).toBe(whiteInput);
  });

  it("decodes indexed palette PNGs (colorType 3 with tRNS) cleanly", () => {
    const plte = Buffer.from([0, 0, 0, 15, 15, 18]);
    const trns = Buffer.from([0, 255]);
    const width = 8;
    const height = 8;
    const rawRows = Buffer.alloc(height * (1 + width));
    for (let y = 0; y < height; y += 1) {
      const dst = y * (1 + width);
      rawRows[dst] = 0;
      for (let x = 0; x < width; x += 1) {
        rawRows[dst + 1 + x] = x >= 2 && x < 6 && y >= 2 && y < 6 ? 1 : 0;
      }
    }
    const indexedPng = encodePng({ width, height, colorType: 3, plte, trns, rawRows });
    const input = { contentType: "image/png", bytes: indexedPng };

    expect(ensureLogoContrast(input, "light")).toBe(input);

    const dark = ensureLogoContrast(input, "dark");
    expect(dark.bytes).not.toEqual(indexedPng);
    const decoded = readRgbPng(dark.bytes);
    expect(decoded.pixel(0, 0)).toEqual([244, 244, 245]);
    expect(decoded.pixel(4, 4)).toEqual([15, 15, 18]);
  });

  it("supports all five PNG scanline filter types (None, Sub, Up, Average, Paeth)", () => {
    for (const filter of [0, 1, 2, 3, 4] as const) {
      const png = makeRgbaPng(
        8,
        8,
        (x, y) => (x >= 2 && x < 6 && y >= 2 && y < 6 ? [12, 14, 16, 255] : [0, 0, 0, 0]),
        filter,
      );
      const dark = ensureLogoContrast({ contentType: "image/png", bytes: png }, "dark");
      const decoded = readRgbPng(dark.bytes);
      expect(decoded.pixel(0, 0), `filter ${filter} corner`).toEqual([244, 244, 245]);
      expect(decoded.pixel(3, 3), `filter ${filter} center`).toEqual([12, 14, 16]);
    }
  });

  it("returns non-PNG, malformed, interlaced, and non-8-bit PNGs unchanged", () => {
    const avif = { contentType: "image/avif", bytes: Buffer.from("not a png") };
    expect(ensureLogoContrast(avif, "dark")).toBe(avif);

    const malformed = { contentType: "image/png", bytes: Buffer.from([137, 80, 78, 71, 13, 10]) };
    expect(ensureLogoContrast(malformed, "dark")).toBe(malformed);

    const interlaced = {
      contentType: "image/png",
      bytes: encodePng({
        width: 4,
        height: 4,
        colorType: 6,
        interlace: 1,
        rawRows: Buffer.alloc(4 * (1 + 16)),
      }),
    };
    expect(ensureLogoContrast(interlaced, "dark")).toBe(interlaced);

    const bitDepth16 = {
      contentType: "image/png",
      bytes: encodePng({
        width: 4,
        height: 4,
        colorType: 6,
        bitDepth: 16,
        rawRows: Buffer.alloc(4 * (1 + 32)),
      }),
    };
    expect(ensureLogoContrast(bitDepth16, "dark")).toBe(bitDepth16);
  });
});
