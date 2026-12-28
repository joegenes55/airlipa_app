/**
 * Protected Payment agreement sharing — QR code, WhatsApp, SMS and plain link.
 *
 * Governing rules from AIR-ARCH-001 applied here:
 *  - "Confirmed funding" (§ near 6.5): a screenshot, SMS message or client-side response is
 *    never acceptable proof of funds. A shared artifact therefore only points at the
 *    authoritative record; it never asserts that money moved.
 *  - Channel parity: "A mobile app, SMS, screenshot or browser response must never
 *    independently mark a transaction as funded." Every channel resolves to the same server-side
 *    state machine, so a grant carries no state of its own.
 *  - "Protected Checkout Link" product pattern: a seller who met a buyer on WhatsApp or Instagram
 *    records the deal, then sends a secure Airlipa link; the private messages stay supporting
 *    information only.
 *  - Notification service: outbound messages use *approved templates*, so copy is versioned and
 *    language-tagged rather than interpolated ad hoc.
 *  - Privacy by design / data minimisation (PDPA): the payload carries the minimum needed to
 *    reach the record — no party ids, no destination account references, no institution names,
 *    no phone numbers.
 *  - FR-M06-09: the commercial term "escrow" is not used before regulatory approval.
 */

import { normalizeMsisdn } from '../phone';
import type { EscrowTerms, ShareChannel, ShareGrant, ShareScope } from './types';

/** Canonical host for the authoritative record. */
export const VERIFY_HOST = 'https://verify.airlipa.app';

/**
 * Short link actually encoded in the QR / SMS / WhatsApp payload. Keeping it short is a
 * correctness decision, not cosmetics: a ~35-character payload encodes as a version-3 QR
 * (29 modules) rather than version 6 (41 modules), which stays scannable when a phone screen is
 * photographed.
 */
export const SHORT_LINK_HOST = 'https://airlipa.app/s';

export const SHARE_RATE_LIMIT = 5;
export const SHARE_RATE_WINDOW_SECONDS = 15 * 60;
export const MIN_GRANT_TTL_SECONDS = 60;
export const MAX_GRANT_TTL_SECONDS = 30 * 24 * 60 * 60;
export const DEFAULT_GRANT_TTL_SECONDS = 24 * 60 * 60;

export const TTL_CHOICES: ReadonlyArray<{ label: string; seconds: number }> = [
  { label: '1 hour', seconds: 60 * 60 },
  { label: '24 hours', seconds: DEFAULT_GRANT_TTL_SECONDS },
  { label: '7 days', seconds: 7 * 24 * 60 * 60 },
];

/** Template catalogue. `sw` is provisional pending localization and compliance sign-off. */
export const SHARE_TEMPLATES = {
  WHATSAPP: 'PP-SHARE-001/en',
  SMS: 'PP-SHARE-002/en',
  QR_CAPTION: 'PP-SHARE-003/en',
  WHATSAPP_SW: 'PP-SHARE-001/sw-draft',
  SMS_SW: 'PP-SHARE-002/sw-draft',
} as const;

/** The line that stops a shared artifact reading as proof of payment, per approved language. */
export const DISCLAIMERS: Record<'en' | 'sw', string> = {
  en: 'This message is not proof of payment.',
  sw: 'Ujumbe huu si ushahidi wa malipo.',
};

const CROCKFORD = '23456789ABCDEFGHJKMNPQRSTVWXYZ'; // no I, L, O, U: safe to read aloud

/**
 * Capability token derivation, shown in full rather than hidden behind a call.
 *
 * In production this is HMAC-SHA-256(secret, grantId | protectedPaymentId | termsVersion |
 * issuedAt), truncated to 50 bits and base32-encoded. Hermes has no WebCrypto and this pilot has
 * no secrets store, so the digest below is a documented arithmetic stand-in: the *shape*
 * (length, alphabet, binding to the aggregate and terms version, expiry) is the real contract,
 * the cryptographic strength is not. Never reuse this derivation for a live grant.
 */
export function deriveToken(secret: string, material: string): string {
  const source = `${secret}|${material}`;
  let a = 5381;
  let b = 40503;
  for (let i = 0; i < source.length; i += 1) {
    const c = source.charCodeAt(i);
    a = (a * 33 + c) % 2147483647;
    b = (b * 31 + c * (i + 7)) % 2147483647;
  }
  let value = a + b * 7919;
  let token = '';
  while (token.length < 10) {
    token += CROCKFORD.charAt(value % CROCKFORD.length);
    value = Math.floor(value / CROCKFORD.length) + a + token.length * 131;
  }
  return token;
}

/** Issues a grant. The recipient address is never stored — only scope, expiry and channel. */
export function issueShareGrant(input: {
  terms: EscrowTerms;
  termsVersion: number;
  channel: ShareChannel;
  scope: ShareScope;
  issuedByPartyId: string;
  secret: string;
  issuedAt: string;
  ttlSeconds: number;
  /** Per-agreement sequence. See the note on `grantId` below. */
  sequence: number;
}): ShareGrant {
  const ttl = Math.min(
    Math.max(MIN_GRANT_TTL_SECONDS, Math.floor(input.ttlSeconds)),
    MAX_GRANT_TTL_SECONDS,
  );
  /*
   * The id carries a sequence number, not just the timestamp. Two shares of one agreement issued
   * in the same instant would otherwise collide, and a duplicated id means the UI renders the same
   * link twice *and* revokeShareGrant() can no longer say which link it closed — revocation would
   * silently leave a live token in the wild. The sequence also makes each re-share a distinct
   * capability, so closing an old QR does not close the new one.
   */
  const grantId = `SHG-${input.terms.humanReference}-${input.channel}-${input.issuedAt}-${input.sequence}`;
  return {
    grantId,
    token: deriveToken(
      input.secret,
      `${grantId}|${input.terms.escrowId}|${input.termsVersion}`,
    ),
    protectedPaymentId: input.terms.escrowId,
    humanReference: input.terms.humanReference,
    termsVersion: input.termsVersion,
    scope: input.scope,
    channel: input.channel,
    issuedAt: input.issuedAt,
    expiresAt: new Date(new Date(input.issuedAt).getTime() + ttl * 1000).toISOString(),
    ttlSeconds: ttl,
    issuedByPartyId: input.issuedByPartyId,
    snapshotHash: input.terms.orderSnapshotHash,
  };
}

/** Usable while unexpired and unrevoked (§6.2 absolute UTC instants). */
export function isGrantUsable(grant: ShareGrant, nowIso: string): boolean {
  const now = new Date(nowIso).getTime();
  if (grant.revokedAt !== undefined) {
    return false;
  }
  if (!Number.isFinite(now)) {
    return false;
  }
  return now < new Date(grant.expiresAt).getTime();
}

export function shortLinkFor(grant: ShareGrant): string {
  return `${SHORT_LINK_HOST}/${grant.token}`;
}

/** What the short link resolves to server-side. */
export function canonicalRecordUri(grant: ShareGrant): string {
  return `${VERIFY_HOST}/pp/${grant.humanReference}/${grant.token}?v=${grant.termsVersion}`;
}

/** Integrity display only — never a secret, never PII. */
export function snapshotFingerprint(hash: string): string {
  return hash.slice(0, 12).toUpperCase();
}

export type TemplateVars = {
  humanReference: string;
  amountLabel: string;
  counterpartyFirstName: string;
  uri: string;
  expiresLabel: string;
};

/**
 * Renders an approved template. `amountLabel` is expected pre-formatted as "TZS 250,000" and
 * `expiresLabel` as a short date, so a single template cannot drift between channels.
 */
export function renderShareMessage(
  channel: ShareChannel,
  vars: TemplateVars,
  language: 'en' | 'sw' = 'en',
): { templateId: string; language: 'en' | 'sw'; text: string } {
  if (channel === 'QR') {
    return {
      templateId: SHARE_TEMPLATES.QR_CAPTION,
      language,
      text: `Airlipa protected payment ${vars.humanReference}. ${vars.amountLabel}. Valid until ${vars.expiresLabel}. ${DISCLAIMERS[language]}`,
    };
  }
  if (channel === 'SMS') {
    // Sized to fit one 160-character GSM-7 segment; see smsSegmentCount and the test for it.
    const text = `Airlipa: view protected payment ${vars.humanReference} of ${vars.amountLabel} at ${vars.uri}. Expires ${vars.expiresLabel}. ${DISCLAIMERS.en}`;
    const swText = `Airlipa: angalia mkataba wa malipo ${vars.humanReference} ya ${vars.amountLabel}. ${vars.uri}. Litafanya kazi hadi ${vars.expiresLabel}. ${DISCLAIMERS.sw}`;
    return {
      templateId: language === 'sw' ? SHARE_TEMPLATES.SMS_SW : SHARE_TEMPLATES.SMS,
      language,
      text: language === 'sw' ? swText : text,
    };
  }
  if (channel === 'WHATSAPP' && language === 'sw') {
    return {
      templateId: SHARE_TEMPLATES.WHATSAPP_SW,
      language,
      text: [
        `Airlipa • Malipo yenye ulinzi ${vars.humanReference}`,
        `${vars.counterpartyFirstName} ameitanda malipo yenye ulinzi ya ${vars.amountLabel}.`,
        `Angalia masharti: ${vars.uri}`,
        `Funguo hili litafanya kazi hadi ${vars.expiresLabel}.`,
        DISCLAIMERS.sw,
        'Airlipa huweka rekodi ya mkataba. Mwashirika aliyesajiliwa ndiye anayeshikilia fedha.',
      ].join('\n'),
    };
  }
  return {
    templateId: channel === 'WHATSAPP' ? SHARE_TEMPLATES.WHATSAPP : SHARE_TEMPLATES.QR_CAPTION,
    language,
    text: [
      `Airlipa • Protected payment ${vars.humanReference}`,
      `${vars.counterpartyFirstName} set up a protected payment of ${vars.amountLabel}.`,
      `Review the terms: ${vars.uri}`,
      `Link expires ${vars.expiresLabel}.`,
      DISCLAIMERS.en,
      'AirLipa records the agreement. The licensed partner holds the money.',
    ].join('\n'),
  };
}

/**
 * Platform deep link for `Linking.openURL`. The recipient address comes only from what the user
 * types at send time; it is never read out of the agreement and never written to the audit trail.
 */
export function buildLaunchUri(
  channel: ShareChannel,
  message: string,
  recipientPhone?: string,
): { uri: string; fallbackUri: string } {
  const phone = normalizeMsisdn(recipientPhone);
  if (channel === 'WHATSAPP') {
    const encoded = encodeURIComponent(message);
    return {
      uri: phone === undefined ? `whatsapp://send?text=${encoded}` : `whatsapp://send?phone=${phone}&text=${encoded}`,
      fallbackUri: `https://wa.me/${phone ?? ''}?text=${encoded}`,
    };
  }
  if (channel === 'SMS') {
    const body = `body=${encodeURIComponent(message)}`;
    // Android parses `sms:NUMBER?body=…`; iOS accepts `&body=` after the first field.
    return {
      uri: phone === undefined ? `sms:?${body}` : `sms:${phone}?${body}`,
      fallbackUri: `sms:${phone ?? ''}`,
    };
  }
  return { uri: message, fallbackUri: message };
}

/**
 * Number handling lives in `src/phone.ts` so sign-up, sign-in and agreement sharing agree on what
 * a usable mobile number is. Re-exported here because callers of this module already import it.
 */
export { isValidMsisdn, normalizeMsisdn } from '../phone';

/**
 * GSM-7 default alphabet plus the extension table (each extension char costs two positions).
 * Anything outside GSM-7 forces UCS-2, which halves the per-segment budget — worth knowing
 * before a template is approved, since Swahili is safe but emoji are not.
 */
function gsmEncoding(text: string): 'GSM-7' | 'UCS-2' {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    const isBasicGsm =
      code === 0x0d ||
      code === 0x0a ||
      (code >= 0x20 && code <= 0x40) ||
      (code >= 0x41 && code <= 0x60) ||
      (code >= 0x61 && code <= 0x7e) ||
      code === 0x00a0 ||
      code === 0xe6 ||
      code === 0xdf ||
      code === 0xe9 ||
      code === 0x24 ||
      code === 0xa3 ||
      code === 0x00a1 ||
      code === 0x20ac;
    if (!isBasicGsm) {
      return 'UCS-2';
    }
  }
  return 'GSM-7';
}

function gsmCharCount(text: string): number {
  let count = 0;
  for (const char of text) {
    count += '^{}[]~|€'.includes(char) ? 2 : 1;
  }
  return count;
}

export function smsSegmentCount(text: string): {
  chars: number;
  encoding: 'GSM-7' | 'UCS-2';
  segments: number;
  multipart: boolean;
} {
  const encoding = gsmEncoding(text);
  const chars = encoding === 'GSM-7' ? gsmCharCount(text) : text.length;
  const single = encoding === 'GSM-7' ? 160 : 70;
  const multi = encoding === 'GSM-7' ? 153 : 67;
  if (chars === 0) {
    return { chars, encoding, segments: 0, multipart: false };
  }
  if (chars <= single) {
    return { chars, encoding, segments: 1, multipart: false };
  }
  return { chars, encoding, segments: Math.ceil(chars / multi), multipart: true };
}

export type PayloadViolation = { rule: string; detail: string };

/**
 * The institution and custody-route names PD-02 keeps out of outbound text.
 *
 * Exported because the receipt share path has to apply the same rule to whatever the ledger happens
 * to hold, and a second copy of this list would drift from the validator it is supposed to agree with.
 *
 * It has to stay in step with the destination picker in `App.tsx`: every bank and every wallet
 * operator a user can choose must appear here, because a name the user can type into a transfer is a
 * name that can otherwise ride out of the app inside a receipt. `M-PESA` was missing from the list
 * while `HALOPESA` and `AIRTEL` were in it, so a top-up receipt named its custody route over chat
 * while an equivalent HaloPesa one did not.
 */
export const INSTITUTION_TOKENS =   /\b(NMB|CRDB|NBC|TPB|STANBIC|KCB|AZANIA|AIRTEL|TIGO|VODACOM|HALOPESA|M-PESA|MPESA|YAS|NATIONAL BANK OF COMMERCE)\b/i;

/** PD-03's shape, kept identical to the check in inspectSharePayload so redaction satisfies it. */
export const EMBEDDED_PHONE = /\+?\d{9,}/g;

/**
 * Make ledger text safe to send: a row naming an institution becomes a neutral phrase (partial
 * replacement would leave "your provider Money · Mobile wallet"), and any 9+ digit run - the shape a
 * Tanzanian MSISDN takes - is masked rather than forwarded.
 */
export function redactForOutbound(value: string): string {
  if (INSTITUTION_TOKENS.test(value)) {
    return 'a partner institution';
  }
  return value.replace(EMBEDDED_PHONE, '••••••••');
}

/**
 * Compliance gate for anything that leaves the app. Called at send time so a template edit that
 * breaks a rule fails loudly instead of shipping silently.
 */
export function inspectSharePayload(payload: {
  text: string;
  uri: string;
  language?: 'en' | 'sw';
  channel?: ShareChannel;
}): PayloadViolation[] {
  const violations: PayloadViolation[] = [];
  const language = payload.language ?? 'en';
  const channel = payload.channel ?? 'LINK';
  const haystack = `${payload.text}\n${payload.uri}`;

  if (/escrow/i.test(haystack)) {
    violations.push({
      rule: 'FR-M06-09',
      detail: 'The commercial term "escrow" may not be used before regulatory approval.',
    });
  }

  // An SMS or screenshot must never read as evidence that funds moved.
  const fundingClaims = [
    /\bfunds?\s+(received|confirmed)\b/i,
    /\b(?:is|was|been)\s+paid\b/i,
    /\bpayment\s+received\b/i,
    /\bfully\s+funded\b/i,
    /\bmoney\s+(?:is\s+)?(?:safe|secured|held)\s+(?:with|by|at)\s+airlipa\b/i,
    /\bwe\s+hold\s+the\s+money\b/i,
    /\bmalipo\s+(?:yamepokelewa|yamehifadhiwa)\b/i,
  ];
  for (const claim of fundingClaims) {
    if (claim.test(haystack)) {
      violations.push({
        rule: 'LED-02',
        detail: `Share payload asserts funding (${claim.source}) — only an authenticated provider confirmation may do that.`,
      });
      break;
    }
  }

  if (!payload.text.includes(DISCLAIMERS[language])) {
    violations.push({
      rule: 'NOTIF-04',
      detail: `Approved templates must carry the "${language}" not-proof-of-payment line.`,
    });
  }

  // Data minimisation: internal identifiers never travel over chat channels. Explicit prefixes
  // only — the customer reference (PP-XXXX-XX) is meant to be shareable and read aloud.
  if (/PTY-|DST-|SCR-|JRN-|\b[A-Z]{3}\d{6,}\b|IBAN/i.test(haystack)) {
    violations.push({
      rule: 'PD-01',
      detail: 'Party ids or destination account references must not appear in a share payload.',
    });
  }
  if (INSTITUTION_TOKENS.test(haystack)) {
    violations.push({
      rule: 'PD-02',
      detail: 'Institution and custody-route names are not disclosed over chat channels.',
    });
  }
  // Digits inside the capability token are not a phone number, so strip URLs before checking.
  const textWithoutUrls = payload.text.replace(/https?:\/\/\S+/g, '');
  if (/\+?\d{9,}/.test(textWithoutUrls)) {
    violations.push({
      rule: 'PD-03',
      detail: 'Phone numbers may not be embedded in template text.',
    });
  }

  const sizing = smsSegmentCount(payload.text);
  if (channel === 'SMS' && sizing.multipart) {
    violations.push({
      rule: 'NOTIF-05',
      detail: `SMS template exceeds one segment (${sizing.chars} chars, ${sizing.segments} segments); shorten it or approve it as multipart.`,
    });
  }

  return violations;
}

export function assertSharePayloadSafe(payload: {
  text: string;
  uri: string;
  language?: 'en' | 'sw';
}): void {
  const violations = inspectSharePayload(payload);
  if (violations.length > 0) {
    throw new Error(
      `Share payload rejected: ${violations.map(v => `${v.rule} — ${v.detail}`).join(' | ')}`,
    );
  }
}

export function firstGivenName(displayName: string): string {
  return displayName.trim().split(/\s+/)[0] ?? displayName;
}

export function shareScopeLabel(scope: ShareScope): string {
  switch (scope) {
    case 'VIEW_TERMS':
      return 'View terms only';
    case 'VIEW_AND_ACCEPT':
      return 'Can review and accept';
    case 'VIEW_AND_FULFIL':
      return 'Can accept and update delivery';
    case 'VIEW_AND_DISPUTE':
      return 'Can review and raise a dispute';
    default:
      return String(scope);
  }
}
