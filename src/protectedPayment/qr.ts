/**
 * QR rendering for shared protected-payment links, with no native dependencies.
 *
 * react-native-svg is not installed here, and adding a native module I cannot build or run in this
 * sandbox would be a gamble. Instead the QR matrix is encoded into a 1-bit PNG data URI, which
 * `Image` renders from core React Native on both platforms. The matrix is returned as well, so the
 * UI can report symbol size and tests can assert structure and pixel fidelity.
 *
 * Payload design: keep the encoded string short. A 29-module symbol survives a photographed
 * screen far better than a 41-module one, which is why `share.ts` issues short links.
 */

import qrcode from 'qrcode-generator';

export type QrErrorCorrection = 'L' | 'M' | 'Q' | 'H';

export type QrMatrix = {
  /** Modules per side, excluding the quiet zone. */
  moduleCount: number;
  /** QR symbol version, 1–40. */
  version: number;
  /** `true` = dark module. */
  modules: boolean[][];
  errorCorrection: QrErrorCorrection;
  /** UTF-8 byte length of the payload. */
  payloadBytes: number;
};

export function buildQrMatrix(text: string, errorCorrection: QrErrorCorrection = 'M'): QrMatrix {
  const symbol = qrcode(0, errorCorrection);
  // Explicit Byte mode: auto-detection would pick Latin-1. The token alphabet is ASCII today,
  // but a future Swahili caption must not silently change the symbol's encoding.
  symbol.addData(text, 'Byte');
  symbol.make();
  const moduleCount = symbol.getModuleCount();
  const modules: boolean[][] = [];
  for (let row = 0; row < moduleCount; row += 1) {
    const line: boolean[] = [];
    for (let col = 0; col < moduleCount; col += 1) {
      line.push(symbol.isDark(row, col));
    }
    modules.push(line);
  }
  return {
    moduleCount,
    version: (moduleCount - 17) / 4,
    modules,
    errorCorrection,
    payloadBytes: utf8Length(text),
  };
}

function utf8Length(text: string): number {
  let total = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 0x80) {
      total += 1;
    } else if (code < 0x800) {
      total += 2;
    } else {
      total += 3;
    }
  }
  return total;
}

/**
 * Finder pattern test: a 7×7 symbol with a dark outer ring, a light ring inside it and a dark
 * 3×3 centre. Chebyshev distance from the centre is 3 (dark), 2 (light), 0–1 (dark).
 */
export function isFinderModule(matrix: boolean[][], row: number, col: number): boolean {
  const size = matrix.length;
  const origins: Array<[number, number]> = [
    [0, 0],
    [0, size - 7],
    [size - 7, 0],
  ];
  return origins.some(([originRow, originCol]) => {
    if (row < originRow || row > originRow + 6 || col < originCol || col > originCol + 6) {
      return false;
    }
    const ring = Math.max(Math.abs(row - (originRow + 3)), Math.abs(col - (originCol + 3)));
    return ring !== 2;
  });
}

/** The three finders must all be present, or no scanner will lock on. */
export function finderPatternsIntact(matrix: boolean[][]): boolean {
  const size = matrix.length;
  const corners: Array<[number, number]> = [
    [3, 3],
    [3, size - 4],
    [size - 4, 3],
  ];
  return corners.every(([row, col]) => matrix[row][col] === true);
}

/** Timing patterns alternate dark/light on row 6 and column 6 between the finders. */
export function timingPatternIntact(matrix: boolean[][]): boolean {
  const size = matrix.length;
  for (let i = 8; i <= size - 9; i += 1) {
    const expected = i % 2 === 0;
    if (matrix[6][i] !== expected) {
      return false;
    }
    if (matrix[i][6] !== expected) {
      return false;
    }
  }
  return true;
}

export type PngOptions = {
  /** Pixels per module. */
  scale?: number;
  /** Quiet-zone modules. ISO/IEC 18004 requires 4. */
  quietZone?: number;
  errorCorrection?: QrErrorCorrection;
};

export type EncodedQr = {
  dataUri: string;
  /** Square image side in pixels. */
  pixelSize: number;
  moduleCount: number;
  version: number;
  /** Total PNG bytes before base64. */
  byteLength: number;
};

/**
 * Encodes the matrix as a 1-bit grayscale PNG (`colorType 0`, `bitDepth 1`) in a data URI.
 *
 * Written directly — zlib stored blocks, Adler-32, CRC-32 — so the output is verifiable in tests
 * and depends on neither Buffer nor btoa, neither of which is guaranteed in Hermes. One bit per
 * module keeps the URI around 8 KB instead of ~120 KB for 8-bit samples.
 */
export function encodeQrPng(text: string, options: PngOptions = {}): EncodedQr {
  const matrix = buildQrMatrix(text, options.errorCorrection ?? 'M');
  const scale = Math.max(1, Math.floor(options.scale ?? 6));
  const quietZone = Math.max(0, Math.floor(options.quietZone ?? 4));
  const pixelSize = (matrix.moduleCount + quietZone * 2) * scale;
  const rowBytes = Math.ceil(pixelSize / 8);

  const raw: number[] = [];
  for (let y = 0; y < pixelSize; y += 1) {
    const moduleRow = Math.floor(y / scale) - quietZone;
    const rowBytesArr: number[] = [];
    let bitIndex = 0;
    let byte = 0;
    for (let x = 0; x < pixelSize; x += 1) {
      const moduleCol = Math.floor(x / scale) - quietZone;
      const inSymbol =
        moduleRow >= 0 &&
        moduleCol >= 0 &&
        moduleRow < matrix.moduleCount &&
        moduleCol < matrix.moduleCount;
      const dark = inSymbol && matrix.modules[moduleRow][moduleCol];
      // Grayscale: 0 = black, 1 = white. The quiet zone is white.
      byte = byte * 2 + (dark ? 0 : 1);
      bitIndex += 1;
      if (bitIndex === 8) {
        rowBytesArr.push(byte);
        byte = 0;
        bitIndex = 0;
      }
    }
    if (bitIndex > 0) {
      // Left-aligned final partial byte, zero-padded, per the PNG spec.
      rowBytesArr.push(byte * Math.pow(2, 8 - bitIndex));
    }
    if (rowBytesArr.length !== rowBytes) {
      throw new Error(`PNG scanline packing error: got ${rowBytesArr.length}, want ${rowBytes}`);
    }
    raw.push(0, ...rowBytesArr); // filter type 0 (None) + this scanline
  }

  const bytes: number[] = [];
  pushBytes(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  writeUInt32(ihdr, 0, pixelSize);
  writeUInt32(ihdr, 4, pixelSize);
  ihdr[8] = 1; // bit depth
  ihdr[9] = 0; // colour type: grayscale
  ihdr[10] = 0; // compression: deflate
  ihdr[11] = 0; // filter method
  ihdr[12] = 0; // interlace: none
  pushChunk(bytes, 'IHDR', ihdr);
  pushChunk(bytes, 'IDAT', zlibStored(raw));
  pushChunk(bytes, 'IEND', []);

  return {
    dataUri: `data:image/png;base64,${toBase64(bytes)}`,
    pixelSize,
    moduleCount: matrix.moduleCount,
    version: matrix.version,
    byteLength: bytes.length,
  };
}

function zlibStored(data: number[]): number[] {
  const out = [0x78, 0x01]; // CMF/FLG: deflate, 32K window; 0x7801 % 31 === 0
  const MAX_BLOCK = 0xffff;
  let offset = 0;
  do {
    const remaining = data.length - offset;
    const isFinal = remaining <= MAX_BLOCK;
    const length = isFinal ? remaining : MAX_BLOCK;
    out.push(isFinal ? 1 : 0);
    out.push(length % 256, Math.floor(length / 256));
    const onesComplement = 65535 - length;
    out.push(onesComplement % 256, Math.floor(onesComplement / 256));
    for (let i = 0; i < length; i += 1) {
      out.push(data[offset + i]);
    }
    offset += length;
  } while (offset < data.length);
  const adler = adler32(data);
  out.push(
    Math.floor(adler / 16777216) % 256,
    Math.floor(adler / 65536) % 256,
    Math.floor(adler / 256) % 256,
    adler % 256,
  );
  return out;
}

function adler32(data: number[]): number {
  let a = 1;
  let b = 0;
  for (let i = 0; i < data.length; i += 1) {
    a = (a + data[i]) % 65521;
    b = (b + a) % 65521;
  }
  return b * 65536 + a;
}

/*
 * CRC-32 is *defined* in terms of bit operations, and the PNG spec (ISO/IEC 10918-1 §5.3,
 * RFC 2089) uses exactly this table-driven form. Rewriting it arithmetically would be slower and
 * far easier to get subtly wrong, so the local rule is disabled rather than the algorithm mangled.
 */
/* eslint-disable no-bitwise */
const CRC_TABLE: number[] = (() => {
  const table: number[] = [];
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table.push(c >>> 0);
  }
  return table;
})();

function crc32(data: number[]): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i += 1) {
    crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pushBytes(target: number[], bytes: number[]): void {
  for (const byte of bytes) {
    target.push(byte & 0xff);
  }
}

function writeUInt32(target: number[], offset: number, value: number): void {
  target[offset] = Math.floor(value / 16777216) % 256;
  target[offset + 1] = Math.floor(value / 65536) % 256;
  target[offset + 2] = Math.floor(value / 256) % 256;
  target[offset + 3] = value % 256;
}

function pushChunk(bytes: number[], type: string, data: number[]): void {
  const header = [0, 0, 0, 0];
  writeUInt32(header, 0, data.length);
  pushBytes(bytes, header);
  const typeBytes: number[] = [];
  for (let i = 0; i < type.length; i += 1) {
    typeBytes.push(type.charCodeAt(i));
  }
  pushBytes(bytes, typeBytes);
  pushBytes(bytes, data);
  const crc = [0, 0, 0, 0];
  writeUInt32(crc, 0, crc32(typeBytes.concat(data)));
  pushBytes(bytes, crc);
}

/* eslint-enable no-bitwise */

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Standard padded base64 computed from bytes, so Hermes needs no Buffer or btoa. */
export function toBase64(bytes: number[]): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const triplet = b0 * 65536 + b1 * 256 + b2;
    out += B64.charAt(Math.floor(triplet / 262144) % 64);
    out += B64.charAt(Math.floor(triplet / 4096) % 64);
    out += i + 1 < bytes.length ? B64.charAt(Math.floor(triplet / 64) % 64) : '=';
    out += i + 2 < bytes.length ? B64.charAt(triplet % 64) : '=';
  }
  return out;
}
