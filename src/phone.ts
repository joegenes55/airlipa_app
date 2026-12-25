/**
 * Mobile-number handling for the pilot (Tanzania only, §6.15).
 *
 * Shared by account sign-up / sign-in and by protected-payment agreement sharing, so both
 * surfaces agree on what a usable number is. No React Native imports: this is unit-testable on
 * its own and could move server-side unchanged.
 */

export const TZ_COUNTRY_CODE = '255';

export function digitsOnly(input: string): string {
  return input.replace(/\D/g, '');
}

/**
 * Tanzanian MSISDN → E.164 digits without the '+'. Local (0713…), bare national (713…),
 * international (+255713…) and international-trunk (00255713…) forms all map to the same value.
 * Anything already international and not +255 is returned as-is, so a visitor number still routes.
 */
export function normalizeMsisdn(input?: string): string | undefined {
  if (input === undefined) {
    return undefined;
  }
  const digits = digitsOnly(input);
  if (digits === '') {
    return undefined;
  }
  if (digits.startsWith(`00${TZ_COUNTRY_CODE}`)) {
    return digits.slice(2);
  }
  if (digits.startsWith(TZ_COUNTRY_CODE)) {
    return digits;
  }
  if (digits.startsWith('0')) {
    return `${TZ_COUNTRY_CODE}${digits.slice(1)}`;
  }
  // Bare national form: people type "713004551" as often as "0713004551". Only treated as local
  // when it has mobile length and a mobile leading digit, so short codes are not rewritten.
  if (digits.length === 9 && (digits.startsWith('6') || digits.startsWith('7'))) {
    return `${TZ_COUNTRY_CODE}${digits}`;
  }
  return digits;
}

/** Shape only: an E.164 subscriber number of plausible length. Use isTanzanianMobile for sign-up. */
export function isValidMsisdn(input: string): boolean {
  const normalized = normalizeMsisdn(input);
  return normalized !== undefined && normalized.length >= 9 && normalized.length <= 15;
}

/**
 * A reachable Tanzanian mobile: 255 + 9 national digits, and the national number starts with 6 or
 * 7 (the ranges assigned to mobile services). Operator-specific prefix tables are deliberately not
 * hardcoded here — they change with porting and new licenses, and a stale table would reject real
 * customers.
 */
export function isTanzanianMobile(input: string): boolean {
  const normalized = normalizeMsisdn(input);
  if (normalized === undefined || !normalized.startsWith(TZ_COUNTRY_CODE)) {
    return false;
  }
  const national = normalized.slice(TZ_COUNTRY_CODE.length);
  return national.length === 9 && (national.startsWith('6') || national.startsWith('7'));
}

/** Display form for confirmations and message previews, e.g. '+255 754 000 111'. */
export function formatMsisdn(input: string): string {
  const normalized = normalizeMsisdn(input);
  if (normalized === undefined) {
    return input.trim();
  }
  if (normalized.startsWith(TZ_COUNTRY_CODE)) {
    const national = normalized.slice(TZ_COUNTRY_CODE.length);
    const grouped = national.replace(/(\d{3})(?=\d)/g, '$1 ').trim();
    return `+${TZ_COUNTRY_CODE} ${grouped}`;
  }
  return `+${normalized.replace(/(\d{3})(?=\d)/g, '$1 ').trim()}`;
}

/** True when the identifier is usable as a sign-in handle over SMS or voice. */
export function canReceiveSms(input: string): boolean {
  return isTanzanianMobile(input);
}
