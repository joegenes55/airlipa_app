/**
 * Mobile-number rules shared by sign-up, sign-in and agreement sharing. One implementation, so the
 * number a customer types at registration, the one they type to log in, and the one a share deep
 * link dials are always the same E.164 value.
 */

import {
  canReceiveSms,
  digitsOnly,
  formatMsisdn,
  isTanzanianMobile,
  isValidMsisdn,
  normalizeMsisdn,
} from '../src/phone';

test('local, international and trunk forms normalise identically', () => {
  const expected = '255713004551';
  for (const form of ['0713 004 551', '+255 713 004 551', '00255713004551', '255713004551', '713004551']) {
    expect(normalizeMsisdn(form)).toBe(expected);
  }
  expect(normalizeMsisdn('')).toBeUndefined();
  expect(normalizeMsisdn(undefined)).toBeUndefined();
  expect(normalizeMsisdn('not a number')).toBeUndefined();
});

test('a Tanzanian mobile is 255 plus nine national digits starting 6 or 7', () => {
  expect(isTanzanianMobile('0713004551')).toBe(true);
  expect(isTanzanianMobile('0613004551')).toBe(true);
  expect(isTanzanianMobile('+255 754 000 111')).toBe(true);
  // Bare national form, typed without the trunk zero, is still the customer's own number.
  expect(isTanzanianMobile('713004551')).toBe(true);
  expect(normalizeMsisdn('713004551')).toBe('255713004551');
  // A 9-digit number that is not a mobile range is left alone rather than guessed at.
  expect(normalizeMsisdn('123456789')).toBe('123456789');
  // Wrong leading digit (not a mobile range).
  expect(isTanzanianMobile('0813004551')).toBe(false);
  // Too short / too long.
  expect(isTanzanianMobile('071300455')).toBe(false);
  expect(isTanzanianMobile('07130045512')).toBe(false);
  expect(isTanzanianMobile('')).toBe(false);
});

test('a foreign number is a plausible MSISDN but not a Tanzanian mobile account', () => {
  const kenyan = '254712345678';
  expect(isValidMsisdn(kenyan)).toBe(true);
  expect(normalizeMsisdn(kenyan)).toBe(kenyan);
  expect(isTanzanianMobile(kenyan)).toBe(false);
});

test('display formatting groups the national number for reading aloud', () => {
  expect(formatMsisdn('0713004551')).toBe('+255 713 004 551');
  expect(formatMsisdn('+255 754 000 111')).toBe('+255 754 000 111');
  expect(formatMsisdn('00255713004551')).toBe('+255 713 004 551');
  expect(formatMsisdn('254712345678')).toBe('+254 712 345 678');
  expect(formatMsisdn('abc')).toBe('abc');
});

test('formatting is idempotent, so a saved value can be re-read safely', () => {
  const once = formatMsisdn('0713004551');
  expect(formatMsisdn(once)).toBe(once);
});

test('only a real mobile can receive the verification SMS', () => {
  expect(canReceiveSms('0713 004 551')).toBe(true);
  expect(canReceiveSms('0713')).toBe(false);
});

test('digitsOnly strips separators typed by a user', () => {
  expect(digitsOnly('+255 (0) 713-004 551')).toBe('2550713004551');
});
