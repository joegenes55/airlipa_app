/**
 * @format
 */

import {
  buildReceiptPdf,
  buildReceiptPdfBytes,
  receiptPdfFileName,
  textWidth,
  type ReceiptPdfData,
} from '../src/receiptPdf';

const receipt: ReceiptPdfData = {
  title: 'Transfer successful',
  amount: 'TZS 75,000',
  caption: 'Asha Mushi',
  status: 'Completed',
  rows: [
    ['Sent to', 'Asha Mushi'],
    ['Destination', 'a partner institution'],
  ],
  reference: 'TX-226008',
  when: '28 December 2026 at 08:07',
  footer: 'This message is not proof of payment.',
};

const SAMPLE = buildReceiptPdf(receipt);

/** Read a xref-style offset out of the file and report what actually lives at that byte. */
function at(text: string, offset: number, length = 12): string {
  return text.slice(offset, offset + length);
}

test('a generated receipt is a PDF, not merely a file named .pdf', () => {
  expect(SAMPLE.startsWith('%PDF-1.4\n')).toBe(true);
  expect(SAMPLE.trimEnd().endsWith('%%EOF')).toBe(true);
  expect(SAMPLE).toContain('/Type /Catalog');
  expect(SAMPLE).toContain('/Type /Page ');
  // One page, A4 portrait, and the two base-14 fonts the layout claims to use.
  expect(SAMPLE).toContain('/MediaBox [0 0 595 842]');
  expect(SAMPLE).toContain('/Count 1');
  expect(SAMPLE).toContain('/BaseFont /Helvetica ');
  expect(SAMPLE).toContain('/BaseFont /Helvetica-Bold');
});

test('the cross-reference table points at the objects it says it does', () => {
  const startxref = Number(SAMPLE.slice(SAMPLE.lastIndexOf('startxref\n') + 'startxref\n'.length).split('\n')[0]);
  // The trailer's offset must land exactly on the xref keyword, or viewers fall back to recovery.
  expect(at(SAMPLE, startxref, 4)).toBe('xref');

  const table = SAMPLE.slice(startxref, SAMPLE.indexOf('trailer', startxref));
  const entries = table.split('\n').filter(line => /^\d{10} \d{5} [nf]/.test(line));
  // Object 0 is the free head slot; the rest are the real objects, in order.
  expect(entries.length).toBeGreaterThanOrEqual(7);
  expect(entries[0]).toBe('0000000000 65535 f ');
  entries.slice(1).forEach((entry, index) => {
    const offset = Number(entry.slice(0, 10));
    expect(at(SAMPLE, offset, `${index + 1} 0 obj`.length)).toBe(`${index + 1} 0 obj`);
  });
});

test('every xref entry is exactly twenty bytes, as the specification requires', () => {
  const table = SAMPLE.slice(SAMPLE.indexOf('xref\n'), SAMPLE.indexOf('trailer'));
  const entries = table.split('\n').filter(line => /^\d{10} \d{5} [nf] ?$/.test(line));
  expect(entries.length).toBeGreaterThanOrEqual(7);
  for (const entry of entries) {
    expect(entry).toHaveLength(19); // plus the newline the table writes after it = 20
  }
});

test('the content stream declares the length it actually has', () => {
  const declared = Number(/\/Length (\d+)/.exec(SAMPLE)?.[1]);
  const body = SAMPLE.slice(SAMPLE.indexOf('stream\n') + 'stream\n'.length, SAMPLE.indexOf('\nendstream'));
  expect(declared).toBe(body.length);
});

test('the receipt prints the fields a dispute needs, in order', () => {
  const order = [
    'AirLipa',
    'PAYMENT RECEIPT',
    'Transfer successful',
    'TZS 75,000',
    'TRANSACTION RECORD',
    'Status',
    'Completed',
    'Sent to',
    'Destination',
    'Amount',
    'Reference',
    'TX-226008',
    'When',
    '28 December 2026 at 08:07',
    'This message is not proof of payment.',
  ];
  let cursor = -1;
  for (const needle of order) {
    const found = SAMPLE.indexOf(needle, cursor + 1);
    expect(found).toBeGreaterThan(cursor);
    cursor = found;
  }
});

test('the counterparty is printed once, not as a caption and again as a row', () => {
  // The heading caption is the transaction title, which for a transfer is also the "Sent to" value.
  // Two identical names on a receipt read like two parties were paid.
  expect((SAMPLE.match(/\(Asha Mushi\) Tj/g) ?? []).length).toBe(1);
  // A top-up's caption is not a row value, so it stays.
  const topUp = buildReceiptPdf({
    ...receipt,
    title: 'Money added',
    caption: 'Wallet top-up',
    rows: [['Added to', 'AirLipa wallet']],
  });
  expect(topUp).toContain('(Wallet top-up) Tj');
});

test('characters a PDF literal cannot carry are escaped rather than dropped', () => {
  const tricky = buildReceiptPdf({
    ...receipt,
    caption: 'Nakwama (Paymaster) \\ Ltd',
    rows: [['Reference note', 'see (invoice) #12']],
  });
  expect(tricky).toContain('Nakwama \\(Paymaster\\) \\\\ Ltd');
  expect(tricky).toContain('see \\(invoice\\) #12');
  // Still structurally valid after the escaping, which is the part that breaks hand-rolled PDFs.
  expect(tricky.startsWith('%PDF-1.4')).toBe(true);
  const startxref = Number(tricky.slice(tricky.lastIndexOf('startxref\n') + 10).split('\n')[0]);
  expect(at(tricky, startxref, 4)).toBe('xref');
});

test('text is written in the encoding the fonts declare', () => {
  const styled = buildReceiptPdf({
    ...receipt,
    caption: 'Asha Mushi — NMB · wallet',
    status: 'Pending ✓',
  });
  const bytes = buildReceiptPdfBytes({
    ...receipt,
    caption: 'Asha Mushi — NMB · wallet',
    status: 'Pending ✓',
  });
  // WinAnsi byte positions, matching /Encoding /WinAnsiEncoding in the font objects.
  expect(styled).toContain('\u0097');
  expect(styled).toContain('\u00b7');
  // The tick has no WinAnsi position, so it degrades to a hyphen instead of a stray byte.
  expect(styled).toContain('Pending -');
  expect(bytes.every(byte => byte >= 0 && byte <= 0xff)).toBe(true);
});

test('characters outside Latin-1 never reach the file', () => {
  const withEmoji = buildReceiptPdf({...receipt, caption: 'Mushi \u{1f642}'});
  const bytes = buildReceiptPdfBytes({...receipt, caption: 'Mushi \u{1f642}'});
  expect(withEmoji).toContain('Mushi ?');
  expect(bytes.some(byte => byte > 0xff)).toBe(false);
});

test('a long destination wraps instead of running off the page', () => {
  const wide = buildReceiptPdf({
    ...receipt,
    rows: [['Destination', 'Cooperative Bank of Tanzania Plc, Dar es Salaam branch, account 0001']],
  });
  // Compared against the same shape with a short value, so the extra operations are the wrap and not
  // the row count.
  const single = buildReceiptPdf({...receipt, rows: [['Destination', 'NMB']]});
  const count = (pdf: string) => (pdf.match(/\) Tj/g) ?? []).length;
  // Two lines for a 67-character destination, so exactly one extra text operation.
  expect(count(wide)).toBe(count(single) + 1);
  // Right-aligned text that is wider than the column would push its pen left past the margin; a
  // wrapped line cannot, and neither can any label. That is the check that a wrap actually happened.
  for (const match of wide.matchAll(/1 0 0 1 ([\d.]+) ([\d.]+) Tm/g)) {
    expect(Number(match[1])).toBeGreaterThanOrEqual(56 - 0.01);
    expect(Number(match[2])).toBeGreaterThanOrEqual(0);
    expect(Number(match[2])).toBeLessThanOrEqual(842);
  }
});

test('the amount is set in bold figures at receipt size', () => {
  expect(SAMPLE).toMatch(/\/F2 26 Tf [^\n]*\(TZS 75,000\) Tj/);
});

test('advance widths come from the font metrics, not a guess', () => {
  // Helvetica-Bold 'M' is 833/1000 em, so four of them at 10pt measure 33.32pt.
  expect(textWidth('MMMM', 10, true)).toBeCloseTo(33.32, 2);
  // Helvetica regular 'i' is 222/1000 em.
  expect(textWidth('iiii', 10)).toBeCloseTo(8.88, 2);
  // The bold face is wider than the regular face at the same size, which is what makes right
  // alignment of the value column land on the same edge.
  // 'TZS 75,000' is a poor probe: Helvetica and Helvetica-Bold share the digit and comma widths, so
  // it measures the same in both faces. Letters are where the faces diverge.
  expect(textWidth('Destination', 10, true)).toBeGreaterThan(textWidth('Destination', 10, false));
});

test('bytes are the file, one char per octet', () => {
  const bytes = buildReceiptPdfBytes(receipt);
  expect(bytes.length).toBe(SAMPLE.length);
  expect(String.fromCharCode(...bytes.slice(0, 8))).toBe('%PDF-1.4');
});

test('the download name is usable and recognisable', () => {
  expect(receiptPdfFileName('TX-226008')).toBe('receipt-TX-226008.pdf');
  // Anything a filesystem would reject, or that would path-jump out of the documents directory, is
  // stripped rather than trusted.
  const traversal = receiptPdfFileName('../../etc/passwd');
  expect(traversal).not.toContain('/');
  expect(traversal.startsWith('receipt-')).toBe(true);
  expect(traversal.endsWith('.pdf')).toBe(true);
  expect(receiptPdfFileName('')).toBe('receipt-airlipa.pdf');
  expect(receiptPdfFileName('TX-226008#draft')).toBe('receipt-TX-226008draft.pdf');
});
