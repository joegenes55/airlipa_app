/**
 * A payment receipt as PDF bytes, with no dependencies.
 *
 * Why hand-rolled: a PDF is a text format. Everything a receipt needs is one page of Helvetica
 * positioned by hand, and the alternative - pulling in pdf-lib or a native print module - buys
 * nothing for a fixed layout while adding either a large JS dependency or a second native surface
 * to build. The whole file is here so the tests can assert the bytes: a `%PDF-1.4` header, an xref
 * table whose offsets actually land on the objects, and an `%%EOF`.
 *
 * Only Latin-1 survives in the output. The core fonts are declared with WinAnsiEncoding, so the
 * typographic characters this app's copy uses (— ’ ·) are mapped to their WinAnsi byte positions
 * and anything unmappable becomes '?'. Writing a raw U+2014 into the stream would be an
 * eight-bit byte that no encoding in the file claims, and each viewer would guess differently.
 *
 * No layout engine: `textWidth` uses the real Helvetica / Helvetica-Bold advance widths from the
 * Adobe AFM metrics, so right-aligned amounts land where the eye expects them.
 */

const PAGE_WIDTH = 595;
const PAGE_HEIGHT = 842;
const MARGIN = 56;
const RIGHT_EDGE = PAGE_WIDTH - MARGIN;
const BASELINE_STEP = 27;

const INK = '0.047 0.086 0.149';
const NAVY = '0.090 0.157 0.239';
const MUTED = '0.392 0.455 0.545';
const HAIRLINE = '0.886 0.910 0.941';

export type ReceiptPdfData = {
  /** The heading the screen shows: "Transfer successful", "Money added". */
  title: string;
  amount: string;
  caption: string;
  status: string;
  /** Per-kind labels, the same rows the screen renders. */
  rows: Array<[string, string]>;
  reference: string;
  when: string;
  /** NOTIF-04's approved line, printed on paper for the same reason it is sent in chat. */
  footer?: string;
};

/** Helvetica advance widths (per 1000 units) for printable ASCII, from the Adobe AFM metrics. */
const HELVETICA_WIDTHS = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556,
  556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667,
  611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667,
  667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500,
  222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];

/** Helvetica-Bold widths for the same range. */
const HELVETICA_BOLD_WIDTHS = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556,
  556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667,
  611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667,
  667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556,
  278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584,
];

/**
 * Typographic characters this app's copy contains, to their WinAnsi byte positions. Anything
 * outside Latin-1 and outside this table is replaced rather than emitted as a stray byte.
 */
const WIN_ANSI_SUBSTITUTES: Record<string, number> = {
  '\u00a0': 0xa0,
  '\u2018': 0x91,
  '\u2019': 0x92,
  '\u201c': 0x93,
  '\u201d': 0x94,
  '\u2013': 0x96,
  '\u2014': 0x97,
  '\u2022': 0x95,
  '\u2026': 0x85,
};

/** Collapse a JS string to the bytes WinAnsiEncoding can actually represent. */
function toWinAnsi(input: string): string {
  let out = '';
  for (const char of input) {
    const code = char.codePointAt(0) ?? 0x3f;
    if (code === 0x2713) {
      // The seal on the screen is an icon; on paper the status word is the record.
      out += '-';
      continue;
    }
    const substitute = WIN_ANSI_SUBSTITUTES[char];
    if (substitute !== undefined) {
      out += String.fromCharCode(substitute);
      continue;
    }
    if (code === 0x9 || code === 0xa || code === 0xd) {
      out += ' ';
      continue;
    }
    // Printable ASCII passes through untouched; control bytes would end the text string early.
    out += code >= 0x20 && code <= 0xff ? char : '?';
  }
  return out;
}

/** Escape a text string for a PDF literal: parentheses and backslashes only, once Latin-1 is set. */
function escapeText(input: string): string {
  return toWinAnsi(input).replace(/([\\()])/g, '\\$1');
}

function charWidth(code: number, bold: boolean): number {
  const table = bold ? HELVETICA_BOLD_WIDTHS : HELVETICA_WIDTHS;
  return code >= 0x20 && code <= 0x7e ? table[code - 0x20] : 556;
}

export function textWidth(text: string, size: number, bold = false): number {
  let total = 0;
  const win = toWinAnsi(text);
  for (let i = 0; i < win.length; i += 1) {
    const code = win.charCodeAt(i);
    total += code >= 0x20 && code <= 0xff ? charWidth(code, bold) : 556;
  }
  return (total * size) / 1000;
}

/** Greedy wrap at word boundaries; a single word longer than the column overflows rather than cut. */
function wrapText(text: string, size: number, bold: boolean, maxWidth: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) {
    return [''];
  }
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current === '' ? word : `${current} ${word}`;
    if (current !== '' && textWidth(candidate, size, bold) > maxWidth) {
      lines.push(current);
      current = word;
    } else {
      current = candidate;
    }
  }
  if (current !== '') {
    lines.push(current);
  }
  return lines;
}

/** The page description language ops, kept tiny: text runs, rules, and filled rectangles. */
class PdfPage {
  private ops: string[] = [];

  text(
    value: string,
    x: number,
    y: number,
    size: number,
    color: string,
    options: { bold?: boolean; align?: 'left' | 'right' } = {},
  ): number {
    const { bold = false, align = 'left' } = options;
    const width = textWidth(value, size, bold);
    const pen = align === 'right' ? x - width : x;
    this.ops.push(
      `BT ${color} rg /${bold ? 'F2' : 'F1'} ${size} Tf 1 0 0 1 ${pen.toFixed(2)} ${y.toFixed(
        2,
      )} Tm (${escapeText(value)}) Tj ET`,
    );
    return width;
  }

  rule(x1: number, x2: number, y: number, color = HAIRLINE, width = 0.7): void {
    this.ops.push(`${color} RG ${width} w ${x1.toFixed(2)} ${y.toFixed(2)} m ${x2.toFixed(2)} ${y.toFixed(2)} l S`);
  }

  fillRect(x: number, y: number, w: number, h: number, color: string): void {
    this.ops.push(`${color} rg ${x.toFixed(2)} ${y.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f`);
  }

  toString(): string {
    return this.ops.join('\n');
  }
}

/** Label on the left, value right-aligned on the same baseline, wrapped if it must be. */
function drawRow(page: PdfPage, label: string, value: string, y: number): number {
  page.text(label, MARGIN, y, 9, MUTED);
  const valueMaxWidth = PAGE_WIDTH - MARGIN * 2 - 150;
  // Measured in the face the value is drawn in. Wrapping with the regular metrics and printing in
  // bold let a line slip past the column edge - the widths differ by a few percent, which is exactly
  // the margin a long bank name needs.
  const lines = wrapText(value, 10, true, valueMaxWidth);
  lines.forEach((line, index) => {
    page.text(line, RIGHT_EDGE, y - index * 14, 10, NAVY, { align: 'right', bold: true });
  });
  return y - BASELINE_STEP - (lines.length - 1) * 14;
}

/**
 * One A4 page, portrait: brand line, the amount as the headline, the itemised record, a rule, then
 * the reference block that survives being forwarded to an accountant.
 */
export function buildReceiptPdf(data: ReceiptPdfData): string {
  const page = new PdfPage();

  // Stacked from the top of the page down, with the baselines named rather than derived, because the
  // first version of this put the brand and the title six points apart and they printed on top of
  // each other. PDF y grows upward, so each band sits below the previous number.
  const BRAND_BASELINE = PAGE_HEIGHT - 52;
  const HEADER_RULE = PAGE_HEIGHT - 64;
  const BAND_TOP = HEADER_RULE - 6;
  const BAND_HEIGHT = 84;
  const BAND_BOTTOM = BAND_TOP - BAND_HEIGHT;
  const TITLE_BASELINE = BAND_TOP - 22;
  const AMOUNT_BASELINE = TITLE_BASELINE - 34;
  const CAPTION_BASELINE = AMOUNT_BASELINE - 16;
  const RECORD_RULE = BAND_BOTTOM - 14;
  let y = RECORD_RULE - 30;

  page.text('AirLipa', MARGIN, BRAND_BASELINE, 14, INK, { bold: true });
  page.text('PAYMENT RECEIPT', RIGHT_EDGE, BRAND_BASELINE, 8.5, MUTED, { align: 'right' });
  page.rule(MARGIN, RIGHT_EDGE, HEADER_RULE);

  // A tint band behind the figure, so the amount reads as the subject of the document.
  page.fillRect(0, BAND_BOTTOM, PAGE_WIDTH, BAND_HEIGHT, '0.973 0.984 0.965');
  page.text(data.title, MARGIN, TITLE_BASELINE, 15, NAVY, { bold: true });
  page.text(data.amount, MARGIN, AMOUNT_BASELINE, 26, INK, { bold: true });
  // The caption is the counterparty, which for a transfer is already the first row of the record.
  // Printing it twice reads like two different people were involved.
  const captionIsRow = data.rows.length > 0 && data.rows[0][1] === data.caption;
  if (data.caption !== '' && !captionIsRow) {
    page.text(data.caption, MARGIN, CAPTION_BASELINE, 9.5, MUTED);
  }

  page.rule(MARGIN, RIGHT_EDGE, RECORD_RULE);
  // The kicker needs its own air: putting it 8 points above the first label printed
  // "TRANSACTION RECORD" directly on top of "Status".
  page.text('TRANSACTION RECORD', MARGIN, RECORD_RULE - 20, 8, MUTED);
  y = RECORD_RULE - 46;

  y = drawRow(page, 'Status', data.status, y);
  for (const [label, value] of data.rows) {
    y = drawRow(page, label, value, y);
  }
  y = drawRow(page, 'Amount', data.amount, y);

  y -= 6;
  page.rule(MARGIN, RIGHT_EDGE, y);
  y -= 26;
  y = drawRow(page, 'Reference', data.reference, y);
  drawRow(page, 'When', data.when, y);

  page.text(data.footer ?? 'Issued from your AirLipa transaction history.', MARGIN, MARGIN, 8.5, MUTED);

  return assemblePdf(page.toString(), data.title);
}

function assemblePdf(contents: string, title: string): string {
  const objects: string[] = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] ` +
      '/Resources << /Font << /F1 5 0 R /F2 6 0 R >> /ProcSet [/PDF /Text] >> /Contents 4 0 R >>',
    `<< /Length ${contents.length} >>\nstream\n${contents}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
    `<< /Title (${escapeText(`AirLipa ${title}`)}) /Producer (AirLipa) /Creator (AirLipa app) >>`,
  ];

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });

  const startxref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) {
    // Exactly 20 bytes per entry: ten digits, space, five digits, space, type, space, CRLF-safe LF.
    pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  }
  pdf +=
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info ${objects.length} 0 R >>\n` +
    `startxref\n${startxref}\n%%EOF\n`;
  return pdf;
}

/** PDF bytes as an unsigned byte array, which is what the file writer takes with 'ascii' encoding. */
export function buildReceiptPdfBytes(data: ReceiptPdfData): number[] {
  const pdf = buildReceiptPdf(data);
  const bytes = new Array<number>(pdf.length);
  for (let i = 0; i < pdf.length; i += 1) {
    // Already Latin-1 by construction; taking the remainder so a stray code point cannot silently
    // write the wrong octet rather than the low byte of a wide char.
    bytes[i] = pdf.charCodeAt(i) % 256;
  }
  return bytes;
}

/** A name the user will recognise in a Downloads folder, and that no filesystem will reject. */
export function receiptPdfFileName(reference: string): string {
  const safe = reference.replace(/[^A-Za-z0-9._-]/g, '').slice(0, 40);
  return `receipt-${safe === '' ? 'airlipa' : safe}.pdf`;
}
