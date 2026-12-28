/**
 * A payment receipt as PDF bytes, with no dependencies.
 *
 * Why hand-rolled: a PDF is a text format. Everything a receipt needs is one page of base-14 fonts
 * positioned by hand, and the alternative - pdf-lib, or a native print module - buys nothing for a
 * fixed layout while adding either a large JS dependency or a second native surface to build. The
 * whole file is here so the tests can assert the actual bytes: a `%PDF-1.4` header, `/Length` values
 * that match the streams they declare, and an xref table whose offsets land on the objects.
 *
 * Only Latin-1 survives in the output. The fonts are declared with WinAnsiEncoding, so the
 * typographic characters this app's copy uses (— ’ ·) are mapped to their WinAnsi byte positions and
 * anything unmappable becomes '?'. Writing a raw U+2014 into the stream would be an eight-bit byte no
 * encoding in the file claims, and each viewer would guess differently.
 *
 * Typography notes, because these are the two things that make hand-written PDF look hand-written:
 * - `textWidth` uses the real Helvetica / Helvetica-Bold advance widths from the Adobe AFM metrics,
 *   and Courier is fixed at 600/1000. Right-aligned columns land on the same edge as a result.
 * - Small caps-style kickers are set with `Tc` (character spacing). Uppercase at 7.5pt without
 *   tracking reads cramped next to the 10pt body, and there is no other way to space it in PDF.
 */

const PAGE_WIDTH = 595;
const PAGE_HEIGHT = 842;
const MARGIN = 48;
const RIGHT_EDGE = PAGE_WIDTH - MARGIN;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2;

const INK = '0.047 0.086 0.149';
const NAVY = '0.090 0.157 0.239';
const MUTED = '0.392 0.455 0.545';
const FAINT = '0.604 0.651 0.722';
const HAIRLINE = '0.886 0.910 0.941';
const BRAND_GREEN = '0.090 0.518 0.329';
// The hero band is a cool neutral so the status pill's own tint has something to sit against: with a
  // green band and a green pill the badge vanished, which the render caught and the tests did not.
const BAND = '0.965 0.976 0.988';
const PLATE = '0.976 0.980 0.988';

const KAPPA = 0.5523;

type Tone = 'success' | 'warning' | 'danger' | 'neutral';

const STATUS_TONES: Record<Tone, { fill: string; text: string }> = {
  success: { fill: '0.886 0.961 0.925', text: BRAND_GREEN },
  warning: { fill: '1 0.957 0.898', text: '0.706 0.412 0.055' },
  danger: { fill: '0.992 0.925 0.925', text: '0.753 0.227 0.169' },
  neutral: { fill: PLATE, text: MUTED },
};

export type ReceiptPdfData = {
  /** The heading the screen shows: "Transfer successful", "Money added". */
  title: string;
  /** Uppercase kicker above the heading, e.g. "WALLET TOP-UP". */
  kindLabel?: string;
  /** Split so the currency can be set smaller than the figure. */
  currency: string;
  amount: string;
  caption: string;
  status: string;
  statusTone?: Tone;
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

type FontKey = 'regular' | 'bold' | 'mono';

const FONT_NAMES: Record<FontKey, string> = { regular: 'F1', bold: 'F2', mono: 'F3' };

function charWidth(code: number, font: FontKey): number {
  if (font === 'mono') {
    return 600;
  }
  const table = font === 'bold' ? HELVETICA_BOLD_WIDTHS : HELVETICA_WIDTHS;
  return code >= 0x20 && code <= 0x7e ? table[code - 0x20] : 556;
}

/**
 * Rendered width of a string, including the tracking that will be applied to it.
 *
 * `tracking` is in points and is added after every glyph except the last, which is what PDF's `Tc`
 * does. Leaving it out of the measurement is how tracked, right-aligned text ends up hanging past
 * the margin.
 */
export function textWidth(text: string, size: number, font: FontKey = 'regular', tracking = 0): number {
  const win = toWinAnsi(text);
  let total = 0;
  for (let i = 0; i < win.length; i += 1) {
    total += charWidth(win.charCodeAt(i), font);
  }
  return (total * size) / 1000 + Math.max(0, win.length - 1) * tracking;
}

/** Greedy wrap at word boundaries; a single word longer than the column overflows rather than cut. */
function wrapText(text: string, size: number, font: FontKey, maxWidth: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) {
    return [''];
  }
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current === '' ? word : `${current} ${word}`;
    if (current !== '' && textWidth(candidate, size, font) > maxWidth) {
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

/** The page description language ops, kept tiny: text runs, rules, and filled shapes. */
class PdfPage {
  private ops: string[] = [];

  text(
    value: string,
    x: number,
    y: number,
    size: number,
    color: string,
    options: { font?: FontKey; align?: 'left' | 'right'; tracking?: number } = {},
  ): number {
    const { font = 'regular', align = 'left', tracking = 0 } = options;
    const width = textWidth(value, size, font, tracking);
    const pen = align === 'right' ? x - width : x;
    this.ops.push(
      `BT ${color} rg /${FONT_NAMES[font]} ${size} Tf ${tracking} Tc 1 0 0 1 ${pen.toFixed(
        2,
      )} ${y.toFixed(2)} Tm (${escapeText(value)}) Tj ET`,
    );
    return width;
  }

  rule(x1: number, x2: number, y: number, color = HAIRLINE, width = 0.7): void {
    this.ops.push(
      `${color} RG ${width} w ${x1.toFixed(2)} ${y.toFixed(2)} m ${x2.toFixed(2)} ${y.toFixed(
        2,
      )} l S`,
    );
  }

  fillRect(x: number, y: number, w: number, h: number, color: string): void {
    this.ops.push(`${color} rg ${x.toFixed(2)} ${y.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f`);
  }

  /**
   * A filled rounded rectangle. PDF has no rounded-rect operator, so the corners are the usual
   * four-point cubic approximation; a plain `re` for a status badge looks like a table cell.
   */
  fillRoundRect(x: number, y: number, w: number, h: number, radius: number, color: string): void {
    const r = Math.min(radius, w / 2, h / 2);
    const k = r * KAPPA;
    const p = (n: number) => n.toFixed(2);
    this.ops.push(
      `${color} rg ${p(x + r)} ${p(y)} m ${p(x + w - r)} ${p(y)} l ` +
        `${p(x + w - k)} ${p(y)} ${p(x + w)} ${p(y + k)} ${p(x + w)} ${p(y + r)} c ` +
        `${p(x + w)} ${p(y + h - r)} l ` +
        `${p(x + w)} ${p(y + h - k)} ${p(x + w - k)} ${p(y + h)} ${p(x + w - r)} ${p(y + h)} c ` +
        `${p(x + r)} ${p(y + h)} l ` +
        `${p(x + k)} ${p(y + h)} ${p(x)} ${p(y + h - k)} ${p(x)} ${p(y + h - r)} c ` +
        `${p(x)} ${p(y + r)} l ${p(x)} ${p(y + k)} ${p(x + k)} ${p(y)} ${p(x + r)} ${p(y)} c h f`,
    );
  }

  toString(): string {
    return this.ops.join('\n');
  }
}

/** A status badge: tinted pill with the word inside, right-aligned on the row. */
function drawBadge(page: PdfPage, label: string, right: number, centerY: number, tone: Tone): void {
  const size = 8.5;
  const tracking = 0.5;
  const width = textWidth(label.toUpperCase(), size, 'bold', tracking) + 20;
  const height = 18;
  const x = right - width;
  const colors = STATUS_TONES[tone];
  page.fillRoundRect(x, centerY - height / 2, width, height, height / 2, colors.fill);
  // Left edge of the text = pill centre minus half the text width, i.e. the glyph string centred on
  // the same axis as the rounded shape rather than offset by the padding twice.
  page.text(
    label.toUpperCase(),
    x + (width - (width - 20)) / 2,
    centerY - size / 2 + 0.5,
    size,
    colors.text,
    { font: 'bold', tracking },
  );
}

/** Section heading: tracked small caps, hairline under it, optional right-hand monospace figure. */
function drawSection(page: PdfPage, label: string, y: number, right?: string, rightFont: FontKey = 'mono'): number {
  page.text(label, MARGIN, y, 7.5, FAINT, { font: 'bold', tracking: 1.1 });
  if (right !== undefined) {
    page.text(right, RIGHT_EDGE, y, 8.5, MUTED, { align: 'right', font: rightFont });
  }
  page.rule(MARGIN, RIGHT_EDGE, y - 9);
  return y - 26;
}

/**
 * One row of the record: label at the measure's left edge, value flush right. The value column is
 * capped so a long bank name wraps into two lines instead of crossing over the label.
 */
function drawRow(page: PdfPage, label: string, value: string, y: number, options: { strong?: boolean } = {}): number {
  const valueFont: FontKey = options.strong ? 'bold' : 'bold';
  page.text(label, MARGIN, y, 9.5, MUTED);
  const valueMaxWidth = CONTENT_WIDTH - 170;
  const lines = wrapText(value, 10.5, valueFont, valueMaxWidth);
  lines.forEach((line, index) => {
    page.text(line, RIGHT_EDGE, y - index * 14, 10.5, NAVY, { align: 'right', font: valueFont });
  });
  return y - (BASELINE_STEP + (lines.length - 1) * 14);
}

const BASELINE_STEP = 29;

/**
 * One A4 page: brand line, a tinted hero band holding the figure, the itemised record, then a
 * reference block set in Courier - the part that gets quoted in a support ticket.
 */
export function buildReceiptPdf(data: ReceiptPdfData): string {
  const page = new PdfPage();

  // Accent bar across the top edge, so the document is recognisable as AirLipa before the wordmark
  // is read. It bleeds to the page edge on purpose; a float inset looks like a table border.
  page.fillRect(0, PAGE_HEIGHT - 8, PAGE_WIDTH, 8, BRAND_GREEN);

  const BRAND_BASELINE = PAGE_HEIGHT - 54;
  page.text('A I R L I P A', MARGIN, BRAND_BASELINE, 12.5, INK, { font: 'bold', tracking: 0.8 });
  page.text('PAYMENT RECEIPT', RIGHT_EDGE, BRAND_BASELINE + 1, 7.5, FAINT, {
    align: 'right',
    font: 'bold',
    tracking: 1.1,
  });
  page.rule(MARGIN, RIGHT_EDGE, PAGE_HEIGHT - 70);

  // Hero band.
  const BAND_TOP = PAGE_HEIGHT - 78;
  const BAND_HEIGHT = 92;
  page.fillRect(MARGIN, BAND_TOP - BAND_HEIGHT, CONTENT_WIDTH, BAND_HEIGHT, BAND);
  let y = BAND_TOP - 26;
  if (data.kindLabel !== undefined && data.kindLabel !== '') {
    page.text(data.kindLabel, MARGIN + 18, y + 20, 7.5, BRAND_GREEN, { font: 'bold', tracking: 1.1 });
  }
  page.text(data.title, MARGIN + 18, y - 2, 15.5, NAVY, { font: 'bold' });
  const figureY = y - 38;
  const amountWidth = textWidth(data.amount, 27, 'bold');
  const currencyWidth = textWidth(data.currency, 11, 'bold') + 5;
  page.text(data.currency, MARGIN + 18, figureY + 12, 11, MUTED, { font: 'bold' });
  page.text(data.amount, MARGIN + 18 + currencyWidth, figureY, 27, INK, { font: 'bold' });
  // The caption is the counterparty, which for a transfer is already the first row of the record.
  // Printing it twice reads like two parties were paid.
  const captionIsRow = data.rows.length > 0 && data.rows[0][1] === data.caption;
  if (data.caption !== '' && !captionIsRow) {
    page.text(data.caption, MARGIN + 18 + currencyWidth + amountWidth + 10, figureY + 3, 9.5, MUTED);
  }
  drawBadge(
    page,
    data.status,
    RIGHT_EDGE - 18,
    BAND_TOP - 24,
    data.statusTone ?? (data.status === 'Completed' ? 'success' : data.status === 'Pending' ? 'warning' : 'danger'),
  );

  // The badge up top is the glance; the row here is the line a printed copy still carries. Both are
  // the same string from the ledger, so they cannot disagree.
  y = drawSection(page, 'TRANSACTION RECORD', BAND_TOP - BAND_HEIGHT - 26);
  const record: Array<[string, string]> = [
    ['Status', data.status],
    ...data.rows,
    ['Amount', `${data.currency} ${data.amount}`],
    ['When', data.when],
  ];
  record.forEach(([label, value], index) => {
    y = drawRow(page, label, value, y);
    if (index < record.length - 1) {
      page.rule(MARGIN, RIGHT_EDGE, y + BASELINE_STEP - 11, HAIRLINE, 0.5);
    }
  });

  // Summary plate, drawn straight after the record rather than pinned to the foot of the page: the
  // version that floated alone near the bottom left a third of the sheet empty. Three columns carry
  // the facts a paper receipt gets quoted for, so they survive being folded, screenshotted cropped,
  // or read over the phone with the itemised block out of sight.
  const PLATE_HEIGHT = 58;
  const plateTop = y - 12;
  page.fillRoundRect(MARGIN, plateTop - PLATE_HEIGHT, CONTENT_WIDTH, PLATE_HEIGHT, 10, PLATE);
  const cell = (CONTENT_WIDTH - 32) / 3;
  const strip: Array<[string, string, FontKey]> = [
    ['AMOUNT', `${data.currency} ${data.amount}`, 'bold'],
    ['STATUS', data.status.toUpperCase(), 'bold'],
    ['REFERENCE', data.reference, 'mono'],
  ];
  strip.forEach(([label, value, font], index) => {
    const x = MARGIN + 16 + index * cell;
    if (index > 0) {
      // Hairline dividers, so three columns read as one row instead of three floating figures.
      page.rule(x - 12, x - 12, plateTop - PLATE_HEIGHT + 10, '0.925 0.941 0.965', 0.6);
    }
    page.text(label, x, plateTop - 22, 7, FAINT, { font: 'bold', tracking: 1 });
    page.text(value, x, plateTop - 40, index === 2 ? 11 : 12.5, INK, { font });
  });

  y = plateTop - PLATE_HEIGHT;

  // Footer: the approved line, and the page identity a printed copy would carry.
  const FOOTER = MARGIN;
  page.rule(MARGIN, RIGHT_EDGE, FOOTER + 22);
  page.text(data.footer ?? 'This message is not proof of payment.', MARGIN, FOOTER, 8.5, MUTED);
  page.text('1 / 1', RIGHT_EDGE, FOOTER, 8.5, FAINT, { align: 'right' });

  return assemblePdf(page.toString(), data.title);
}

function assemblePdf(contents: string, title: string): string {
  const objects: string[] = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] ` +
      '/Resources << /Font << /F1 5 0 R /F2 6 0 R /F3 7 0 R >> /ProcSet [/PDF /Text] >> /Contents 4 0 R >>',
    `<< /Length ${contents.length} >>\nstream\n${contents}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>',
    `<< /Title (${escapeText(`AirLipa ${title}`)}) /Author (AirLipa) /Producer (AirLipa) /Subject (Payment receipt) >>`,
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
    // Exactly 20 bytes per entry: ten digits, space, five digits, space, type, space, LF.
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
