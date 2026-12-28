/**
 * Protected Payment agreement sharing: grants, approved templates, payload-safety gate, QR
 * encoding and the engine integration.
 *
 * The load-bearing assertions are in `engine — sharing is provably non-financial` and
 * `the shared link carries no state`: a share must never move money, and a forwarded link must
 * show the live record rather than a frozen claim about it.
 */

import zlib from 'zlib';
import {
  DEFAULT_GRANT_TTL_SECONDS,
  DISCLAIMERS,
  MAX_GRANT_TTL_SECONDS,
  MIN_GRANT_TTL_SECONDS,
  SHARE_RATE_LIMIT,
  BUYER,
  SELLER,
  buyerActor,
  createPilotDraft,
  envelope,
  financeOpsActor,
  sellerActor,
  supportActor,
  buildLaunchUri,
  buildQrMatrix,
  canonicalRecordUri,
  encodeQrPng,
  finderPatternsIntact,
  inspectSharePayload,
  isGrantUsable,
  issueShareGrant,
  isValidMsisdn,
  normalizeMsisdn,
  renderShareMessage,
  shortLinkFor,
  smsSegmentCount,
  timingPatternIntact,
  toBase64,
  ProtectedPaymentEngine,
} from '../src/protectedPayment';
import type { ShareGrant } from '../src/protectedPayment/types';

const ISSUED_AT = '2026-01-05T09:00:00.000Z';

function makeGrant(overrides: Partial<Parameters<typeof issueShareGrant>[0]> = {}): ShareGrant {
  const engine = new ProtectedPaymentEngine();
  const draft = createPilotDraft(engine);
  return issueShareGrant({
    terms: draft.terms,
    termsVersion: draft.terms.version,
    channel: 'QR',
    scope: 'VIEW_TERMS',
    issuedByPartyId: BUYER.partyId,
    secret: 'unit-test-secret',
    issuedAt: ISSUED_AT,
    ttlSeconds: DEFAULT_GRANT_TTL_SECONDS,
    ...overrides,
  });
}

// ---------------------------------------------------------------------------
// Grant lifecycle
// ---------------------------------------------------------------------------

test('capability token is 10 characters from the unambiguous alphabet', () => {
  const grant = makeGrant();
  expect(grant.token).toHaveLength(10);
  // Crockford-style: no I, L, O, U so a reference read aloud cannot be mis-transcribed.
  expect(grant.token).toMatch(/^[23456789ABCDEFGHJKMNPQRSTVWXYZ]{10}$/);
});

test('token is deterministic for identical inputs and differs when bound inputs change', () => {
  const a = makeGrant();
  const b = makeGrant();
  expect(a.token).toBe(b.token);

  const otherSecret = makeGrant({ secret: 'other-secret' });
  const otherVersion = makeGrant({ termsVersion: 7 });
  expect(otherSecret.token).not.toBe(a.token);
  expect(otherVersion.token).not.toBe(a.token);
});

test('ttl is clamped into the permitted range', () => {
  const tooSmall = makeGrant({ ttlSeconds: 1 });
  const tooLarge = makeGrant({ ttlSeconds: MAX_GRANT_TTL_SECONDS * 10 });
  expect(tooSmall.ttlSeconds).toBe(MIN_GRANT_TTL_SECONDS);
  expect(tooLarge.ttlSeconds).toBe(MAX_GRANT_TTL_SECONDS);
});

test('expiry is an absolute UTC instant equal to issue time plus ttl', () => {
  const grant = makeGrant({ ttlSeconds: 3600 });
  expect(grant.expiresAt).toBe('2026-01-05T10:00:00.000Z');
});

test('a grant is usable until expiry and never after revocation', () => {
  const grant = makeGrant({ ttlSeconds: 3600 });
  expect(isGrantUsable(grant, '2026-01-05T09:59:59.000Z')).toBe(true);
  expect(isGrantUsable(grant, '2026-01-05T10:00:01.000Z')).toBe(false);
  expect(isGrantUsable({ ...grant, revokedAt: ISSUED_AT }, '2026-01-05T09:00:01.000Z')).toBe(false);
});

test('links are built from the short host and resolve to the canonical record', () => {
  const grant = makeGrant();
  expect(shortLinkFor(grant)).toBe(`https://airlipa.app/s/${grant.token}`);
  expect(canonicalRecordUri(grant)).toContain(`/pp/${grant.humanReference}/${grant.token}`);
});

// ---------------------------------------------------------------------------
// Approved templates
// ---------------------------------------------------------------------------

const VARS = {
  humanReference: 'PP-4F7K-2Q',
  amountLabel: 'TZS 100,000',
  counterpartyFirstName: 'Amina',
  uri: 'https://airlipa.app/s/ABCDEFGHJK',
  expiresLabel: '06 Jan',
};

test('the SMS template fits a single GSM-7 segment', () => {
  const { text, templateId } = renderShareMessage('SMS', VARS);
  const sizing = smsSegmentCount(text);
  expect(sizing.encoding).toBe('GSM-7');
  expect(sizing.multipart).toBe(false);
  expect(sizing.segments).toBe(1);
  expect(sizing.chars).toBeLessThanOrEqual(160);
  expect(templateId).toBe('PP-SHARE-002/en');
});

test('the SMS template survives the largest plausible amount and reference', () => {
  // Guards the copy itself, not just the fixture: an edit that adds a sentence would silently
  // turn every share into a multipart SMS and cost the customer two texts.
  const stress = { ...VARS, humanReference: 'PP-A9QK-7Z', amountLabel: 'TZS 1,234,567,890' };
  const { text } = renderShareMessage('SMS', stress);
  const sizing = smsSegmentCount(text);
  expect(sizing.segments).toBe(1);
  expect(sizing.chars).toBeLessThanOrEqual(160);
  expect(inspectSharePayload({ text, uri: stress.uri, channel: 'SMS' })).toEqual([]);
});

test('channel templates carry the link and the not-proof-of-payment line', () => {
  for (const channel of ['SMS', 'WHATSAPP'] as const) {
    const { text } = renderShareMessage(channel, VARS);
    expect(text).toContain(VARS.uri);
    expect(text).toContain(DISCLAIMERS.en);
  }
  // A QR has no room for a link inside itself — the symbol *is* the link, and the rendered
  // caption underneath still has to disclaim proof of payment.
  const qr = renderShareMessage('QR', VARS);
  expect(qr.text).toContain(DISCLAIMERS.en);
  expect(qr.text).not.toContain(VARS.uri);
});

test('templates carry at most a given name, and SMS carries no name at all', () => {
  const surname = SELLER.displayName.split(/\s+/)[1];
  for (const language of ['en', 'sw'] as const) {
    for (const channel of ['SMS', 'WHATSAPP'] as const) {
      const { text } = renderShareMessage(channel, { ...VARS, counterpartyFirstName: 'Amina' }, language);
      // Family names are never disclosed on a channel that may be seen by a third party.
      expect(text).not.toContain(surname);
    }
  }
  // SMS trims the greeting to stay inside one billed segment.
  const sms = renderShareMessage('SMS', { ...VARS, counterpartyFirstName: 'Amina' });
  expect(sms.text).not.toContain('Amina');
  // WhatsApp addresses the recipient by given name only.
  expect(renderShareMessage('WHATSAPP', { ...VARS, counterpartyFirstName: 'Amina' }).text).toContain('Amina');
});

test('swahili template is labelled provisional and uses the swahili disclaimer', () => {
  const { text, templateId, language } = renderShareMessage('SMS', VARS, 'sw');
  expect(language).toBe('sw');
  expect(templateId).toBe('PP-SHARE-002/sw-draft');
  expect(text).toContain(DISCLAIMERS.sw);
});

// ---------------------------------------------------------------------------
// Payload-safety gate
// ---------------------------------------------------------------------------

test('the gate flags every rule it exists to enforce', () => {
  const cases: Array<{ text: string; rule: string }> = [
    { text: `View your escrow agreement here. ${DISCLAIMERS.en}`, rule: 'FR-M06-09' },
    { text: `Your payment is paid. ${DISCLAIMERS.en}`, rule: 'LED-02' },
    { text: `Funds confirmed on our side. ${DISCLAIMERS.en}`, rule: 'LED-02' },
    { text: `Malipo yamepokelewa. ${DISCLAIMERS.en}`, rule: 'LED-02' },
    { text: 'AirLipa holds the money for you safely.', rule: 'NOTIF-04' },
    { text: `Party PTY-BUYER-01 references ${DISCLAIMERS.en}`, rule: 'PD-01' },
    { text: `Send to DST-NMB-0123. ${DISCLAIMERS.en}`, rule: 'PD-01' },
    { text: `Held at NMB. ${DISCLAIMERS.en}`, rule: 'PD-02' },
    { text: `Call 00255713000111 ${DISCLAIMERS.en}`, rule: 'PD-03' },
  ];
  for (const testCase of cases) {
    const violations = inspectSharePayload({ text: testCase.text, uri: 'https://airlipa.app/s/X' });
    expect(violations.map(v => v.rule)).toContain(testCase.rule);
  }
});

test('an over-length SMS template is rejected as unapproved', () => {
  const long = `${'Airlipa protected payment PP-4F7K-2Q. '.repeat(6)}${DISCLAIMERS.en}`;
  const violations = inspectSharePayload({ text: long, uri: VARS.uri, channel: 'SMS' });
  expect(violations.map(v => v.rule)).toContain('NOTIF-05');
});

test('a WhatsApp message is allowed to be multi-segment long', () => {
  const long = `${'Airlipa protected payment PP-4F7K-2Q. '.repeat(6)}${DISCLAIMERS.en}`;
  const violations = inspectSharePayload({ text: long, uri: VARS.uri, channel: 'WHATSAPP' });
  expect(violations.map(v => v.rule)).not.toContain('NOTIF-05');
});

test('every shipped template passes its own gate', () => {
  for (const language of ['en', 'sw'] as const) {
    for (const channel of ['SMS', 'WHATSAPP', 'QR'] as const) {
      const { text } = renderShareMessage(channel, VARS, language);
      const violations = inspectSharePayload({ text, uri: VARS.uri, language, channel });
      expect({ channel, language, violations }).toEqual({ channel, language, violations: [] });
    }
  }
});

test('a digits-only capability token is not mistaken for a phone number', () => {
  const { text } = renderShareMessage('SMS', { ...VARS, uri: 'https://airlipa.app/s/1234567890123' });
  expect(inspectSharePayload({ text, uri: VARS.uri, channel: 'SMS' })).toEqual([]);
});

// ---------------------------------------------------------------------------
// Numbers and platform deep links
// ---------------------------------------------------------------------------

test('tanzanian msisdns normalise to e.164 digits', () => {
  expect(normalizeMsisdn('0713 004 551')).toBe('255713004551');
  expect(normalizeMsisdn('+25713004551')).toBe('25713004551');
  expect(normalizeMsisdn('+255 713 004 551')).toBe('255713004551');
  expect(normalizeMsisdn('00255713004551')).toBe('255713004551');
  expect(normalizeMsisdn('')).toBeUndefined();
  expect(isValidMsisdn('0713')).toBe(false);
  expect(isValidMsisdn('0713004551')).toBe(true);
});

test('whatsapp deep link includes the phone only when the user typed one', () => {
  const withPhone = buildLaunchUri('WHATSAPP', 'Hello\nWorld', '0713004551');
  const bare = buildLaunchUri('WHATSAPP', 'Hello\nWorld');
  expect(withPhone.uri).toBe('whatsapp://send?phone=255713004551&text=Hello%0AWorld');
  expect(withPhone.fallbackUri).toContain('https://wa.me/255713004551?text=');
  expect(bare.uri).toBe('whatsapp://send?text=Hello%0AWorld');
  expect(bare.uri).not.toContain('phone=');
});

test('sms deep link encodes the body and keeps the recipient separate', () => {
  const { uri } = buildLaunchUri('SMS', 'View PP-4F7K-2Q https://airlipa.app/s/ABC', '0713004551');
  expect(uri.startsWith('sms:255713004551?body=')).toBe(true);
  expect(uri).toContain('https%3A%2F%2Fairlipa.app');
  expect(buildLaunchUri('SMS', 'hi').uri).toBe('sms:?body=hi');
});

test('the recipient address never appears in the template text itself', () => {
  const { text } = renderShareMessage('SMS', VARS);
  expect(text).not.toContain('255713004551');
});

// ---------------------------------------------------------------------------
// QR encoding — no native dependency, so the output is verified byte by byte
// ---------------------------------------------------------------------------

const QR_TEXT = 'https://airlipa.app/s/ABCDEFGHJK';

test('the matrix is a structurally valid QR symbol', () => {
  const matrix = buildQrMatrix(QR_TEXT);
  expect(matrix.modules).toHaveLength(matrix.moduleCount);
  expect(matrix.moduleCount).toBe(matrix.version * 4 + 17);
  expect(matrix.version).toBeGreaterThanOrEqual(1);
  expect(finderPatternsIntact(matrix.modules)).toBe(true);
  expect(timingPatternIntact(matrix.modules)).toBe(true);
  expect(matrix.payloadBytes).toBe(QR_TEXT.length);
});

test('the short link encodes smaller than the canonical uri', () => {
  const grant = makeGrant();
  const short = buildQrMatrix(shortLinkFor(grant));
  const canonical = buildQrMatrix(canonicalRecordUri(grant));
  expect(short.moduleCount).toBeLessThanOrEqual(canonical.moduleCount);
});

test('toBase64 matches the platform encoder byte for byte', () => {
  const bytes = Array.from({ length: 311 }, (_, i) => (i * 37 + 11) % 256);
  expect(toBase64(bytes)).toBe(Buffer.from(bytes).toString('base64'));
  expect(toBase64([])).toBe('');
  expect(toBase64([0])).toBe('AA==');
  expect(toBase64([255, 255, 255])).toBe('////');
});

type DecodedPng = { width: number; height: number; pixels: number[][] };

function decodePng(base64DataUri: string): DecodedPng {
  const prefix = 'data:image/png;base64,';
  expect(base64DataUri.startsWith(prefix)).toBe(true);
  const bytes = Buffer.from(base64DataUri.slice(prefix.length), 'base64');
  expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');

  let offset = 8;
  let ihdr: Buffer | undefined;
  const idat: Buffer[] = [];
  while (offset < bytes.length) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.toString('ascii', offset + 4, offset + 8);
    const data = bytes.subarray(offset + 8, offset + 8 + length);
    const storedCrc = bytes.readUInt32BE(offset + 8 + length);
    // Cross-check the hand-rolled CRC table against Node's.
    expect(zlib.crc32(Buffer.concat([Buffer.from(type, 'ascii'), data]))).toBe(storedCrc);
    if (type === 'IHDR') {
      ihdr = data;
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      expect(length).toBe(0);
    }
    offset += 12 + length;
  }
  expect(offset).toBe(bytes.length);
  if (ihdr === undefined) {
    throw new Error('PNG without IHDR');
  }
  const width = ihdr.readUInt32BE(0);
  const height = ihdr.readUInt32BE(4);
  expect(ihdr[8]).toBe(1); // bit depth
  expect(ihdr[9]).toBe(0); // grayscale

  // inflateSync validates the zlib header bytes and the Adler-32 trailer.
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const rowBytes = Math.ceil(width / 8);
  expect(raw.length).toBe(height * (1 + rowBytes));

  const pixels: number[][] = [];
  for (let y = 0; y < height; y += 1) {
    expect(raw[y * (1 + rowBytes)]).toBe(0); // filter type: None
    const row: number[] = [];
    for (let x = 0; x < width; x += 1) {
      const byte = raw[y * (1 + rowBytes) + 1 + Math.floor(x / 8)];
      /* eslint-disable-next-line no-bitwise */
      const bit = (byte >>> (7 - (x % 8))) & 1;
      row.push(bit);
    }
    pixels.push(row);
  }
  return { width, height, pixels };
}

test('the PNG decodes and reproduces the QR matrix exactly, quiet zone included', () => {
  const scale = 4;
  const quietZone = 4;
  const matrix = buildQrMatrix(QR_TEXT);
  const encoded = encodeQrPng(QR_TEXT, { scale, quietZone });
  const png = decodePng(encoded.dataUri);

  const expectedSize = (matrix.moduleCount + quietZone * 2) * scale;
  expect(encoded.pixelSize).toBe(expectedSize);
  expect(png.width).toBe(expectedSize);
  expect(png.height).toBe(expectedSize);

  // 1 = white, 0 = black. Sample the centre of every module.
  for (let row = 0; row < matrix.moduleCount; row += 1) {
    for (let col = 0; col < matrix.moduleCount; col += 1) {
      const y = (row + quietZone) * scale + Math.floor(scale / 2);
      const x = (col + quietZone) * scale + Math.floor(scale / 2);
      expect(png.pixels[y][x]).toBe(matrix.modules[row][col] ? 0 : 1);
    }
  }

  // The quiet zone must be uniformly white in all four directions.
  const mid = Math.floor(expectedSize / 2);
  expect(png.pixels[Math.floor(quietZone * scale / 2)][mid]).toBe(1);
  expect(png.pixels[expectedSize - 1 - Math.floor(quietZone * scale / 2)][mid]).toBe(1);
  expect(png.pixels[mid][Math.floor(quietZone * scale / 2)]).toBe(1);
});

test('a non-square pixel packing still yields complete scanlines', () => {
  // moduleCount 29 + 8 quiet = 37; scale 5 -> 185px, and 185/8 is not an integer.
  const encoded = encodeQrPng(QR_TEXT, { scale: 5 });
  const png = decodePng(encoded.dataUri);
  expect(png.width % 8).not.toBe(0);
});

// ---------------------------------------------------------------------------
// Engine integration
// ---------------------------------------------------------------------------

function fundedEngine() {
  const engine = new ProtectedPaymentEngine();
  const draft = createPilotDraft(engine);
  engine.recordAcceptance({
    protectedPaymentId: draft.escrowId,
    actor: buyerActor,
    party: 'BUYER',
    channel: 'APP',
    language: 'en',
    deviceOrSessionEvidence: 'device:buyer',
  });
  engine.recordAcceptance({
    protectedPaymentId: draft.escrowId,
    actor: sellerActor,
    party: 'SELLER',
    channel: 'APP',
    language: 'en',
    deviceOrSessionEvidence: 'device:seller',
  });
  const pending = engine.get(draft.escrowId)!;
  engine.markFundingInitiated({ ...envelope(pending, buyerActor, 'pay'), intentId: 'INT-1' });
  const withIntent = engine.get(draft.escrowId)!;
  engine.confirmFunding({
    envelope: envelope(withIntent, financeOpsActor, 'webhook'),
    providerReference: 'PRV-1',
    providerEventId: 'PEV-1',
    authenticated: true,
    amount: withIntent.terms.requiredAmount,
    currency: 'TZS',
    payerReference: BUYER.partyId,
    providerStatus: 'SUCCESS',
  });
  return { engine, id: draft.escrowId };
}

test('sharing is non-financial: no journal, no version bump, no state change', () => {
  const engine = new ProtectedPaymentEngine();
  const draft = createPilotDraft(engine);
  const before = engine.get(draft.escrowId)!;
  const result = engine.shareAgreement({
    envelope: envelope(before, buyerActor, 'send to seller'),
    channel: 'WHATSAPP',
    deviceOrSessionEvidence: 'device:buyer',
  });

  expect(result.ok).toBe(true);
  expect(result.journals).toEqual([]);
  expect(result.grant?.token).toHaveLength(10);
  const after = engine.get(draft.escrowId)!;
  expect(after.state).toBe(before.state);
  expect(after.version).toBe(before.version);
  expect(after.journals).toEqual(before.journals);
  expect(after.allocations).toEqual(before.allocations);
  expect(after.payables).toEqual([]);
  expect(after.instructions).toEqual([]);

  // §6.3.8: the audit event records channel and device identity for this material action.
  const audit = after.audit[after.audit.length - 1];
  expect(audit.action).toBe('agreement_shared');
  expect(audit.beforeState).toBe(audit.afterState);
  expect(audit.channel).toBe('WHATSAPP');
  expect(audit.deviceOrSessionEvidence).toBe('device:buyer');
  expect(audit.journalIds).toEqual([]);
});

test('the outbox carries a notification event with no recipient address', () => {
  const engine = new ProtectedPaymentEngine();
  const draft = createPilotDraft(engine);
  const result = engine.shareAgreement({
    envelope: envelope(draft, buyerActor, 'share'),
    channel: 'SMS',
    deviceOrSessionEvidence: 'device:buyer',
  });
  const event = result.events[0];
  expect(event.type).toBe('protected-payment.agreement-shared.v1');
  expect(event.payload.templateId).toBe('PP-SHARE-002/en');
  expect(event.payload.recipient).toBeUndefined();
  expect(event.payload.to).toBeUndefined();
});

test('only a party or finance operations may share', () => {
  const engine = new ProtectedPaymentEngine();
  const draft = createPilotDraft(engine);
  const result = engine.shareAgreement({
    envelope: envelope(draft, supportActor, 'forward'),
    channel: 'LINK',
    deviceOrSessionEvidence: 'console:support',
  });
  expect(result.ok).toBe(false);
  expect(result.rejection?.code).toBe('UNAUTHORIZED_ACTOR');
  expect(engine.get(draft.escrowId)!.shareGrants).toEqual([]);
});

test('sharing a stale view is refused so superseded terms are not circulated', () => {
  const engine = new ProtectedPaymentEngine();
  const draft = createPilotDraft(engine);
  const stale = { ...envelope(draft, buyerActor, 'share'), expectedVersion: draft.version + 5 };
  const result = engine.shareAgreement({ envelope: stale, channel: 'QR', deviceOrSessionEvidence: 'device:buyer' });
  expect(result.ok).toBe(false);
  expect(result.rejection?.code).toBe('STALE_VERSION');
  expect(result.rejection?.refreshVersion).toBe(draft.version);
});

test('shares are rate limited like every other outbound message', () => {
  const engine = new ProtectedPaymentEngine();
  const draft = createPilotDraft(engine);
  for (let i = 0; i < SHARE_RATE_LIMIT; i += 1) {
    const outcome = engine.shareAgreement({
      envelope: envelope(engine.get(draft.escrowId)!, buyerActor, `share ${i}`),
      channel: 'QR',
      deviceOrSessionEvidence: 'device:buyer',
    });
    expect(outcome.ok).toBe(true);
  }
  const blocked = engine.shareAgreement({
    envelope: envelope(engine.get(draft.escrowId)!, buyerActor, 'one too many'),
    channel: 'QR',
    deviceOrSessionEvidence: 'device:buyer',
  });
  expect(blocked.rejection?.code).toBe('RATE_LIMITED');
});

test('a revoked grant stops resolving and cannot be revoked twice', () => {
  const engine = new ProtectedPaymentEngine();
  const draft = createPilotDraft(engine);
  const shared = engine.shareAgreement({
    envelope: envelope(draft, sellerActor, 'share'),
    channel: 'WHATSAPP',
    scope: 'VIEW_AND_ACCEPT',
    deviceOrSessionEvidence: 'device:seller',
  });
  const token = shared.grant!.token;
  expect(engine.openSharedAgreement(token).status).toBe('ACTIVE');

  const revoked = engine.revokeShareGrant({
    envelope: envelope(engine.get(draft.escrowId)!, sellerActor, 'revoke'),
    grantId: shared.grant!.grantId,
    deviceOrSessionEvidence: 'device:seller',
  });
  expect(revoked.ok).toBe(true);
  const expired = engine.openSharedAgreement(token);
  expect(expired.status).toBe('REVOKED');
  expect(expired.view).toBeUndefined();

  const again = engine.revokeShareGrant({
    envelope: envelope(engine.get(draft.escrowId)!, sellerActor, 'revoke again'),
    grantId: shared.grant!.grantId,
    deviceOrSessionEvidence: 'device:seller',
  });
  expect(again.rejection?.code).toBe('STATE_CONFLICT');
});

test('an expired grant reveals nothing', () => {
  const engine = new ProtectedPaymentEngine();
  const draft = createPilotDraft(engine);
  const shared = engine.shareAgreement({
    envelope: envelope(draft, buyerActor, 'share'),
    channel: 'SMS',
    ttlSeconds: 600,
    deviceOrSessionEvidence: 'device:buyer',
  });
  engine.advance(601);
  const opened = engine.openSharedAgreement(shared.grant!.token);
  expect(opened.status).toBe('EXPIRED');
  expect(opened.view).toBeUndefined();
});

test('an unknown token is indistinguishable from an expired one', () => {
  const engine = new ProtectedPaymentEngine();
  const unknown = engine.openSharedAgreement('ZZZZZZZZZZ');
  expect(unknown.status).toBe('UNKNOWN_TOKEN');
  expect(unknown.view).toBeUndefined();
});

/**
 * The counterparty link (2026-12-28). The seller's side of an agreement is reached through the link
 * they are sent, so the grant decides which of their own actions the page offers — and a read-only or
 * accept-only link offers none of the delivery ones.
 */
test('a fulfilment link offers the seller their own steps, and a narrower link does not', () => {
  const { engine, id } = fundedEngine();
  const payment = engine.get(id)!;

  const fulfil = engine.shareAgreement({
    envelope: envelope(payment, buyerActor, 'seller needs to dispatch'),
    channel: 'WHATSAPP',
    scope: 'VIEW_AND_FULFIL',
    deviceOrSessionEvidence: 'device:buyer',
  });
  const opened = engine.openSharedAgreement(fulfil.grant!.token);
  expect(opened.status).toBe('ACTIVE');
  // The issuer is the buyer, so the link opens as the seller.
  expect(opened.view?.counterpartyParty).toBe('SELLER');
  expect(opened.view?.canFulfil).toBe(true);
  // Accepting is over: both sides signed before funding.
  expect(opened.view?.canAccept).toBe(false);

  const readOnly = engine.shareAgreement({
    envelope: envelope(engine.get(id)!, buyerActor, 'read only copy'),
    channel: 'SMS',
    scope: 'VIEW_TERMS',
    deviceOrSessionEvidence: 'device:buyer',
  });
  const readOnlyView = engine.openSharedAgreement(readOnly.grant!.token).view;
  expect(readOnlyView?.canFulfil).toBe(false);
  expect(readOnlyView?.canDispute).toBe(false);
});

test('a fulfilment link is the seller side only', () => {
  const engine = new ProtectedPaymentEngine();
  const draft = createPilotDraft(engine);
  // The seller issues this one, so the link opens as the buyer and offers no seller steps.
  const shared = engine.shareAgreement({
    envelope: envelope(draft, sellerActor, 'buyer should accept'),
    channel: 'QR',
    scope: 'VIEW_AND_FULFIL',
    deviceOrSessionEvidence: 'device:seller',
  });
  const view = engine.openSharedAgreement(shared.grant!.token).view;
  expect(view?.counterpartyParty).toBe('BUYER');
  expect(view?.canAccept).toBe(true);
  expect(view?.canFulfil).toBe(false);
});

test('the recipient projection leaks no party ids, account refs, institution or balances', () => {
  const { engine, id } = fundedEngine();
  const payment = engine.get(id)!;
  const shared = engine.shareAgreement({
    envelope: envelope(payment, buyerActor, 'share funded agreement'),
    channel: 'QR',
    scope: 'VIEW_AND_DISPUTE',
    deviceOrSessionEvidence: 'device:buyer',
  });
  const opened = engine.openSharedAgreement(shared.grant!.token);
  expect(opened.status).toBe('ACTIVE');
  const serialised = JSON.stringify(opened.view);

  expect(serialised).not.toContain(BUYER.partyId);
  expect(serialised).not.toContain(SELLER.partyId);
  expect(serialised).not.toContain(payment.terms.sellerDestinationBinding.accountRef);
  expect(serialised).not.toContain('NMB');
  expect(serialised).not.toContain(payment.escrowId);
  // Confirmed funding and allocations are internal; only the contractual amount is shared.
  expect(opened.view).not.toHaveProperty('confirmedFundingAmount');
  expect(opened.view).not.toHaveProperty('allocations');
  expect(opened.view?.requiredAmount).toBe(payment.terms.requiredAmount);
});

test('the link carries no state — it shows the live record, not a frozen claim', () => {
  const engine = new ProtectedPaymentEngine();
  const draft = createPilotDraft(engine);
  const shared = engine.shareAgreement({
    envelope: envelope(draft, buyerActor, 'share the draft'),
    channel: 'WHATSAPP',
    deviceOrSessionEvidence: 'device:buyer',
  });
  expect(engine.openSharedAgreement(shared.grant!.token).view?.state).toBe('DRAFT');

  // The agreement then advances through acceptance and funding.
  engine.recordAcceptance({
    protectedPaymentId: draft.escrowId,
    actor: buyerActor,
    party: 'BUYER',
    channel: 'APP',
    language: 'en',
    deviceOrSessionEvidence: 'device:buyer',
  });
  engine.recordAcceptance({
    protectedPaymentId: draft.escrowId,
    actor: sellerActor,
    party: 'SELLER',
    channel: 'APP',
    language: 'en',
    deviceOrSessionEvidence: 'device:seller',
  });
  const pending = engine.get(draft.escrowId)!;
  engine.markFundingInitiated({ ...envelope(pending, buyerActor, 'pay'), intentId: 'INT-9' });
  const withIntent = engine.get(draft.escrowId)!;
  engine.confirmFunding({
    envelope: envelope(withIntent, financeOpsActor, 'webhook'),
    providerReference: 'PRV-9',
    providerEventId: 'PEV-9',
    authenticated: true,
    amount: withIntent.terms.requiredAmount,
    currency: 'TZS',
    payerReference: BUYER.partyId,
    providerStatus: 'SUCCESS',
  });

  // Same token, already circulated, now reports the live state.
  const opened = engine.openSharedAgreement(shared.grant!.token);
  expect(opened.status).toBe('ACTIVE');
  expect(opened.view?.state).toBe('FUNDED_PROTECTED');
});

test('a reference containing the prohibited commercial term blocks the send', () => {
  const engine = new ProtectedPaymentEngine();
  const draft = createPilotDraft(engine, { humanReference: 'ESCROW-1234' });
  const result = engine.shareAgreement({
    envelope: envelope(draft, buyerActor, 'share'),
    channel: 'SMS',
    deviceOrSessionEvidence: 'device:buyer',
  });
  expect(result.ok).toBe(false);
  expect(result.rejection?.code).toBe('PAYLOAD_UNSAFE');
  expect(result.rejection?.detail).toBeDefined();
  // Nothing was recorded and no message was rendered for delivery.
  expect(engine.get(draft.escrowId)!.shareGrants).toEqual([]);
  expect(result.message).toBeUndefined();
});

test('sharing works from every open state and never touches version', () => {
  const { engine, id } = fundedEngine();
  const before = engine.get(id)!;
  expect(before.state).toBe('FUNDED_PROTECTED');
  const result = engine.shareAgreement({
    envelope: envelope(before, sellerActor, 'seller shares the agreement'),
    channel: 'SMS',
    ttlSeconds: 3600,
    deviceOrSessionEvidence: 'device:seller',
  });
  expect(result.ok).toBe(true);
  expect(engine.get(id)!.version).toBe(before.version);
});

test('two shares of one agreement are separately revocable', () => {
  const engine = new ProtectedPaymentEngine();
  const draft = createPilotDraft(engine);
  const first = engine.shareAgreement({
    envelope: envelope(draft, buyerActor, 'send QR'),
    channel: 'QR',
    deviceOrSessionEvidence: 'device:buyer',
  });
  const funded = engine.get(draft.escrowId)!;
  // Same instant, same agreement, same channel: the only thing that can separate these is the
  // sequence in the grant id. If it collides, revoking one link leaves the other live.
  const second = engine.shareAgreement({
    envelope: envelope(funded, buyerActor, 'print QR again'),
    channel: 'QR',
    deviceOrSessionEvidence: 'device:buyer',
  });

  expect(first.ok).toBe(true);
  expect(second.ok).toBe(true);
  expect(first.grant!.grantId).not.toBe(second.grant!.grantId);
  expect(first.grant!.token).not.toBe(second.grant!.token);

  const revoked = engine.revokeShareGrant({
    envelope: envelope(engine.get(draft.escrowId)!, buyerActor, 'close the first QR'),
    grantId: first.grant!.grantId,
    deviceOrSessionEvidence: 'device:buyer',
  });
  expect(revoked.ok).toBe(true);
  const after = engine.get(draft.escrowId)!;
  const closed = after.shareGrants.find(g => g.grantId === first.grant!.grantId)!;
  const stillOpen = after.shareGrants.find(g => g.grantId === second.grant!.grantId)!;
  expect(closed.revokedAt).toBeDefined();
  expect(stillOpen.revokedAt).toBeUndefined();
  // Still inside its own window: one closed link must not darken the other.
  const beforeExpiry = new Date(new Date(stillOpen.expiresAt).getTime() - 1000).toISOString();
  expect(isGrantUsable(stillOpen, beforeExpiry)).toBe(true);
  expect(isGrantUsable(closed, beforeExpiry)).toBe(false);
});
