/**
 * @format
 */

import fs from 'fs';
import path from 'path';
import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import { Image, Linking, Text } from 'react-native';
import App, { ICON_GLYPHS } from '../App';

jest.mock('react-native-safe-area-context', () =>
  require('react-native-safe-area-context/jest/mock').default,
);

jest.useFakeTimers();

async function renderApp() {
  let renderer: ReactTestRenderer.ReactTestRenderer | undefined;
  await ReactTestRenderer.act(() => {
    renderer = ReactTestRenderer.create(<App />);
  });
  return renderer!;
}

async function pressButton(
  renderer: ReactTestRenderer.ReactTestRenderer,
  label: string,
) {
  const button = renderer.root
    .findAllByProps({ accessibilityLabel: label })
    .find(node => typeof node.props.onPress === 'function');
  expect(button).toBeDefined();
  await ReactTestRenderer.act(() => {
    button!.props.onPress();
  });
}

async function setField(
  renderer: ReactTestRenderer.ReactTestRenderer,
  label: string,
  value: string,
) {
  const input = renderer.root
    .findAllByProps({ accessibilityLabel: label })
    .find(node => typeof node.props.onChangeText === 'function');
  expect(input).toBeDefined();
  await ReactTestRenderer.act(() => {
    input!.props.onChangeText(value);
  });
}

/** All rendered strings, with React's split children flattened back into one line each. */
function renderedTexts(renderer: ReactTestRenderer.ReactTestRenderer): string[] {
  const flatten = (children: unknown): string => {
    if (Array.isArray(children)) {
      return children.map(flatten).join('');
    }
    return typeof children === 'string' || typeof children === 'number'
      ? String(children)
      : '';
  };
  return renderer.root.findAllByType(Text).map(node => flatten(node.props.children));
}

/** True when any Text node renders `fragment`, across interpolated children. */
function containsText(
  renderer: ReactTestRenderer.ReactTestRenderer,
  fragment: string,
) {
  return renderedTexts(renderer).some(text => text.includes(fragment));
}

function showsText(renderer: ReactTestRenderer.ReactTestRenderer, text: string) {
  return renderer.root
    .findAllByType(Text)
    .some(node => node.props.children === text);
}

async function goToLogin(renderer: ReactTestRenderer.ReactTestRenderer) {
  await pressButton(renderer, 'Continue to AirLipa');
  await pressButton(renderer, 'I already have an account');
}

async function completeRegistration(renderer: ReactTestRenderer.ReactTestRenderer) {
  await pressButton(renderer, 'Create an account');
  await setField(renderer, 'Password', 'password123');
  await setField(renderer, 'Confirm password', 'password123');
  await pressButton(renderer, 'Create account');
  for (let index = 1; index <= 6; index += 1) {
    await setField(renderer, `Verification code digit ${index}`, '1');
  }
  await pressButton(renderer, 'Verify account');
}

test('renders correctly', async () => {
  await renderApp();
});

test('opens SMS verification from account setup', async () => {
  const renderer = await renderApp();
  await pressButton(renderer, 'Continue to AirLipa');
  await pressButton(renderer, 'Create an account');
  await setField(renderer, 'Password', 'password123');
  await setField(renderer, 'Confirm password', 'password123');
  await pressButton(renderer, 'Create account');
  expect(showsText(renderer, 'Check your phone')).toBe(true);
  // The number collected at sign-up is the one the code is sent to.
  expect(containsText(renderer, 'by SMS to +255 754 000 111')).toBe(true);
});

test('logs in and opens the wallet dashboard', async () => {
  const renderer = await renderApp();
  await login(renderer);
  expect(containsText(renderer, 'Habari, Neema')).toBe(true);
  // The dashboard renders the balance inside an interpolated line, so match on the fragment.
  expect(containsText(renderer, 'TZS 482,500')).toBe(true);
});

test('completes identity review and returns to login', async () => {
  const renderer = await renderApp();
  await goToLogin(renderer);
  await completeRegistration(renderer);
  expect(showsText(renderer, 'Verify your identity')).toBe(true);
  await pressButton(renderer, 'Submit for verification');
  expect(showsText(renderer, 'Verification in review')).toBe(true);
  await pressButton(renderer, 'Continue to login');
  await submitCredentials(renderer);
  expect(containsText(renderer, 'Habari, Neema')).toBe(true);
});

test('sends a transfer through review and confirmation', async () => {
  const renderer = await renderApp();
  await login(renderer);
  await pressButton(renderer, 'Send');
  await pressButton(renderer, 'Continue');
  await pressButton(renderer, 'Review transfer');
  await pressButton(renderer, 'Continue to confirmation');
  await pressButton(renderer, 'Send TZS 75,000');
  expect(showsText(renderer, 'Transfer successful')).toBe(true);
});

test('adds money and shows a top-up receipt', async () => {
  const renderer = await renderApp();
  await login(renderer);
  await pressButton(renderer, 'Add money');
  await setField(renderer, 'Amount in Tanzanian shillings', '50000');
  await setField(renderer, 'Account or mobile number', '0754 000 111');
  await pressButton(renderer, 'Continue to review');
  expect(containsText(renderer, 'Wallet after this')).toBe(true);
  // A top-up must have no fee and must not claim to move protected money.
  expect(containsText(renderer, 'TZS 0')).toBe(true);
  await pressButton(renderer, 'Authorize top-up');
  await pressButton(renderer, 'Add TZS 50,000');
  expect(showsText(renderer, 'Money added')).toBe(true);
  await pressButton(renderer, 'Back to home');
  // The balance went up by the top-up, not down.
  expect(containsText(renderer, 'TZS 532,500')).toBe(true);
});

test('refuses a top-up below the minimum without changing the balance', async () => {
  const renderer = await renderApp();
  await login(renderer);
  await pressButton(renderer, 'Add money');
  await setField(renderer, 'Amount in Tanzanian shillings', '500');
  await pressButton(renderer, 'Continue to review');
  expect(containsText(renderer, 'Enter an amount of TZS 1,000 or more')).toBe(true);
  // Rejected before the review step, so nothing was committed to the ledger.
  expect(containsText(renderer, '2 / 3 · REVIEW')).toBe(false);
  await pressButton(renderer, 'Go back');
  expect(containsText(renderer, 'TZS 482,500')).toBe(true);
});

test('completes a bill payment and shows its receipt', async () => {
  const renderer = await renderApp();
  await login(renderer);
  // Bills moved off the dashboard: All services -> Bill payments.
  await pressButton(renderer, 'All services');
  await pressButton(renderer, 'Bill payments');
  await pressButton(renderer, 'TANESCO - Electricity (LUKU)');
  await pressButton(renderer, 'Fetch bill');
  await pressButton(renderer, 'Continue to confirmation');
  await pressButton(renderer, 'Pay bill');
  expect(showsText(renderer, 'Bill payment receipt')).toBe(true);
});

// ---------------------------------------------------------------------------
// Protected Payment (escrow) integration — drives the real engine through the UI.
// ---------------------------------------------------------------------------

/** Drives the real engine from the UI to a funded agreement and stops on the detail screen. */
async function openFundedDetail(
  renderer: ReactTestRenderer.ReactTestRenderer,
  amount = '120000',
) {
  await login(renderer);
  await pressButton(renderer, 'See protected payments');
  await pressButton(renderer, 'Start a protected payment');
  await setField(renderer, 'Amount in Tanzanian shillings', amount);
  await pressButton(renderer, 'Review terms and fees');
  await pressButton(renderer, 'Accept terms as buyer');
  await pressButton(renderer, 'Seller accepts too (demo)');
  await pressButton(renderer, `Pay TZS ${Number(amount).toLocaleString('en-US')}`);
}

/**
 * Signs in the way the app now demands: an identifier plus a password of at least eight
 * characters. The mobile route is the default, matching how the account was created.
 */
async function submitCredentials(renderer: ReactTestRenderer.ReactTestRenderer) {
  await setField(renderer, 'Password', 'password123');
  await pressButton(renderer, 'Log in');
}

async function login(
  renderer: ReactTestRenderer.ReactTestRenderer,
  method: 'MOBILE' | 'EMAIL' = 'MOBILE',
) {
  await goToLogin(renderer);
  if (method === 'EMAIL') {
    await pressButton(renderer, 'Sign in with email');
  }
  await submitCredentials(renderer);
}

test('walks a protected payment from draft to funded through the UI', async () => {
  const renderer = await renderApp();
  await login(renderer);

  await pressButton(renderer, 'See protected payments');
  await pressButton(renderer, 'Start a protected payment');

  await setField(renderer, 'Amount in Tanzanian shillings', '250000');
  await pressButton(renderer, 'Review terms and fees');

  // Terms and pre-disclosed fees are shown before acceptance (§6.7).
  expect(showsText(renderer, 'Check the terms before you accept')).toBe(true);
  expect(showsText(renderer, 'Seller receives')).toBe(true);

  await pressButton(renderer, 'Accept terms as buyer');
  await pressButton(renderer, 'Seller accepts too (demo)');
  expect(showsText(renderer, 'Pay through the licensed partner')).toBe(true);

  await pressButton(renderer, 'Pay TZS 250,000');
  // The aggregate advanced to FUNDED_PROTECTED and the rail reports the stage.
  expect(showsText(renderer, 'PROTECTED')).toBe(true);
  expect(showsText(renderer, 'CONFIRMED')).toBe(true);
  // §6.5: money is protected, never described as received by the seller.
  expect(
    showsText(renderer, 'TZS 250,000 is protected. Release it only when you confirm delivery.'),
  ).toBe(true);
});

test('protects value, disputes it and records the freeze in the ledger', async () => {
  const renderer = await renderApp();
  await login(renderer);
  await pressButton(renderer, 'See protected payments');
  await pressButton(renderer, 'Start a protected payment');
  await setField(renderer, 'Amount in Tanzanian shillings', '120000');
  await pressButton(renderer, 'Review terms and fees');
  await pressButton(renderer, 'Accept terms as buyer');
  await pressButton(renderer, 'Seller accepts too (demo)');
  await pressButton(renderer, 'Pay TZS 120,000');
  await pressButton(renderer, 'Seller has started fulfilment');
  await pressButton(renderer, 'Record verified delivery evidence');
  expect(showsText(renderer, 'CONFIRM')).toBe(true);
  await pressButton(renderer, 'Something is wrong — raise a dispute');
  await pressButton(renderer, 'Freeze the money and open a dispute');

  // The freeze is a real ledger entry, not just a badge.
  expect(showsText(renderer, 'DISPUTED')).toBe(true);
  expect(containsText(renderer, 'DSP-')).toBe(true);
  expect(containsText(renderer, ' frozen')).toBe(true);
  expect(containsText(renderer, '120,000')).toBe(true);
  await pressButton(renderer, 'Open ledger and audit trail');
  expect(showsText(renderer, 'DISPUTE_FREEZE')).toBe(true);
  // The audit trail carries the exact aggregate state names from §6.3.3.
  expect(containsText(renderer, 'DISPUTE_FROZEN')).toBe(true);
  expect(containsText(renderer, 'AWAITING_ACCEPTANCE')).toBe(true);
  // Funding and freeze journals both exist, and the ledger stays balanced.
  expect(showsText(renderer, 'FUNDING_CONFIRMED')).toBe(true);
  expect(containsText(renderer, '2500')).toBe(true);
});

test('surfaces a rejection instead of silently ignoring an illegal transition', async () => {
  const renderer = await renderApp();
  await login(renderer);
  await pressButton(renderer, 'See protected payments');
  await pressButton(renderer, 'Start a protected payment');
  await setField(renderer, 'Amount in Tanzanian shillings', '999');
  await pressButton(renderer, 'Review terms and fees');
  // Below the demo floor: the form refuses and explains, without creating an agreement.
  expect(showsText(renderer, 'Enter a whole amount of TZS 1,000 or more.')).toBe(true);
});

test('customer-facing copy never markets the service as escrow (FR-M06-09)', async () => {
  const renderer = await renderApp();
  const scan = () => {
    expect(renderedTexts(renderer).filter(text => /escrow/i.test(text))).toEqual([]);
  };

  // Sign-up and sign-in first, including the mobile fields added for phone-based accounts.
  await pressButton(renderer, 'Continue to AirLipa');
  await pressButton(renderer, 'Create an account');
  scan();
  await pressButton(renderer, 'Log in');
  scan();
  await pressButton(renderer, 'Sign in with email');
  scan();

  await submitCredentials(renderer);
  await pressButton(renderer, 'See protected payments');
  scan();

  await pressButton(renderer, 'Start a protected payment');
  await setField(renderer, 'Amount in Tanzanian shillings', '300000');
  await pressButton(renderer, 'Review terms and fees');
  scan();
});

// ---------------------------------------------------------------------------
// Contract sharing — QR, WhatsApp, SMS
// ---------------------------------------------------------------------------

test('the share screen renders a real QR image for the agreement link', async () => {
  const renderer = await renderApp();
  await openFundedDetail(renderer);
  await pressButton(renderer, 'Share this agreement');
  expect(showsText(renderer, 'Send the agreement, not a promise')).toBe(true);

  await pressButton(renderer, 'Create share link');
  const qrImages = renderer.root
    .findAllByType(Image)
    .filter(node => String(node.props.source?.uri ?? '').startsWith('data:image/png;base64,'));
  expect(qrImages).toHaveLength(1);
  expect(qrImages[0].props.accessibilityLabel).toContain('QR code for https://airlipa.app/s/');
  expect(containsText(renderer, 'This message is not proof of payment.')).toBe(true);
});

test('the WhatsApp channel previews the approved template and opens the deep link', async () => {
  const openURL = jest
    .spyOn(Linking, 'openURL')
    .mockResolvedValue(undefined) as jest.MockedFunction<typeof Linking.openURL>;
  const renderer = await renderApp();
  await openFundedDetail(renderer);
  await pressButton(renderer, 'Share this agreement');
  await pressButton(renderer, 'Share by WhatsApp');
  await setField(renderer, 'Recipient number (optional)', '0713004551');
  await pressButton(renderer, 'Create share link');

  expect(containsText(renderer, 'PP-SHARE-001/en')).toBe(true);
  expect(containsText(renderer, 'Review the terms: https://airlipa.app/s/')).toBe(true);
  // No surname, no ids, no account reference.
  expect(containsText(renderer, 'Juma')).toBe(false);
  expect(containsText(renderer, 'DST-')).toBe(false);

  await pressButton(renderer, 'Open WhatsApp');
  expect(openURL).toHaveBeenCalledTimes(1);
  const launched = openURL.mock.calls[0][0];
  expect(launched.startsWith('whatsapp://send?phone=255713004551&text=')).toBe(true);
  openURL.mockRestore();
});

test('the SMS channel reports segment sizing and never embeds the number in the text', async () => {
  const openURL = jest
    .spyOn(Linking, 'openURL')
    .mockResolvedValue(undefined) as jest.MockedFunction<typeof Linking.openURL>;
  const renderer = await renderApp();
  await openFundedDetail(renderer);
  await pressButton(renderer, 'Share this agreement');
  await pressButton(renderer, 'Share by SMS');
  await setField(renderer, 'Recipient number (optional)', '0713004551');
  await pressButton(renderer, 'Create share link');

  // One billed segment, and the size is shown so the operator can see the constraint.
  expect(containsText(renderer, '1 segment')).toBe(true);
  expect(containsText(renderer, 'GSM-7')).toBe(true);
  await pressButton(renderer, 'Open SMS');
  const launched = openURL.mock.calls[0][0];
  expect(launched.startsWith('sms:255713004551?body=')).toBe(true);
  // The body must not carry the recipient's own number.
  expect(decodeURIComponent(launched.split('body=')[1])).not.toContain('255713004551');
  openURL.mockRestore();
});

test('a revoked link stops resolving in the recipient preview', async () => {
  const renderer = await renderApp();
  await openFundedDetail(renderer);
  await pressButton(renderer, 'Share this agreement');
  await pressButton(renderer, 'Create share link');
  await pressButton(renderer, 'Preview what they see');
  expect(containsText(renderer, 'Protected payment PP-')).toBe(true);
  // A viewer sees the live state, not whatever state the link was created in.
  expect(containsText(renderer, 'sha256')).toBe(true);

  await pressButton(renderer, 'Back to sharing');
  await pressButton(renderer, 'Revoke QR link');
  await pressButton(renderer, 'Preview what they see');
  expect(containsText(renderer, 'withdrawn by the person who sent it')).toBe(true);
});

test('share rate limiting surfaces the rejection instead of failing silently', async () => {
  const renderer = await renderApp();
  await openFundedDetail(renderer);
  await pressButton(renderer, 'Share this agreement');
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await pressButton(renderer, 'Create share link');
    await pressButton(renderer, 'Create share link');
  }
  expect(containsText(renderer, 'agreement shares per')).toBe(true);
});

test('shared screens carry no commercial escrow wording', async () => {
  const renderer = await renderApp();
  await openFundedDetail(renderer);
  await pressButton(renderer, 'Share this agreement');
  await pressButton(renderer, 'Create share link');
  expect(renderedTexts(renderer).filter(text => /escrow/i.test(text))).toEqual([]);
});

// ---------------------------------------------------------------------------
// Mobile number at registration, and phone-or-email sign-in
// ---------------------------------------------------------------------------

test('registration collects a mobile number and normalises it to E.164', async () => {
  const renderer = await renderApp();
  await pressButton(renderer, 'Continue to AirLipa');
  await pressButton(renderer, 'Create an account');

  expect(showsText(renderer, 'Mobile number')).toBe(true);
  // Live feedback under the field, so the customer sees the number that will actually be dialled.
  expect(containsText(renderer, 'Saved as +255 754 000 111')).toBe(true);

  await setField(renderer, 'Mobile number', '0713 004 551');
  expect(containsText(renderer, 'Saved as +255 713 004 551')).toBe(true);

  await setField(renderer, 'Password', 'password123');
  await setField(renderer, 'Confirm password', 'password123');
  await pressButton(renderer, 'Create account');
  expect(showsText(renderer, 'Check your phone')).toBe(true);
  expect(containsText(renderer, 'by SMS to +255 713 004 551')).toBe(true);
});

test('registration refuses a number that is not a Tanzanian mobile', async () => {
  const renderer = await renderApp();
  await pressButton(renderer, 'Continue to AirLipa');
  await pressButton(renderer, 'Create an account');
  await setField(renderer, 'Mobile number', '0713');
  expect(containsText(renderer, 'Not a Tanzanian mobile number yet')).toBe(true);

  await setField(renderer, 'Password', 'password123');
  await setField(renderer, 'Confirm password', 'password123');
  await pressButton(renderer, 'Create account');

  expect(containsText(renderer, 'Enter a reachable Tanzanian mobile number')).toBe(true);
  // Refused before the account is created, so no verification SMS is ever sent.
  expect(containsText(renderer, 'Check your phone')).toBe(false);
});

test('local, international and trunk forms of one number all sign in', async () => {
  const renderer = await renderApp();
  await goToLogin(renderer);
  await setField(renderer, 'Mobile number', '+255 754 000 111');
  expect(containsText(renderer, 'Recognised as +255 754 000 111')).toBe(true);
  await setField(renderer, 'Mobile number', '00255754000111');
  expect(containsText(renderer, 'Recognised as +255 754 000 111')).toBe(true);
  await setField(renderer, 'Mobile number', '0754 000 111');
  expect(containsText(renderer, 'Recognised as +255 754 000 111')).toBe(true);
  await submitCredentials(renderer);
  expect(containsText(renderer, 'Habari, Neema')).toBe(true);
});

test('the email route swaps the identifier field and still signs in', async () => {
  const renderer = await renderApp();
  await goToLogin(renderer);
  await pressButton(renderer, 'Sign in with email');
  expect(showsText(renderer, 'Mobile number')).toBe(false);
  expect(showsText(renderer, 'Email address')).toBe(true);

  await submitCredentials(renderer);
  expect(containsText(renderer, 'Habari, Neema')).toBe(true);
});

test('sign-in rejects a bad identifier or a short password before doing anything', async () => {
  const renderer = await renderApp();
  await goToLogin(renderer);

  await setField(renderer, 'Mobile number', '0713 00 4');
  await setField(renderer, 'Password', 'password123');
  await pressButton(renderer, 'Log in');
  expect(containsText(renderer, 'Enter the mobile number on your account')).toBe(true);
  expect(containsText(renderer, 'Habari, Neema')).toBe(false);

  await setField(renderer, 'Mobile number', '0754 000 111');
  await setField(renderer, 'Password', 'short');
  await pressButton(renderer, 'Log in');
  expect(containsText(renderer, 'Enter your password (at least 8 characters)')).toBe(true);
  expect(containsText(renderer, 'Habari, Neema')).toBe(false);

  await setField(renderer, 'Password', 'password123');
  await pressButton(renderer, 'Log in');
  expect(containsText(renderer, 'Habari, Neema')).toBe(true);
});

test('recovery offers the same two routes and validates the destination first', async () => {
  const renderer = await renderApp();
  await goToLogin(renderer);
  await pressButton(renderer, 'Forgot password?');
  expect(containsText(renderer, 'SEND CODE TO')).toBe(true);

  // Mobile is the default route, matching sign-in.
  await setField(renderer, 'Mobile number', '0813 004 551');
  await pressButton(renderer, 'Send recovery code');
  expect(containsText(renderer, 'Enter the mobile number on your account')).toBe(true);
  expect(containsText(renderer, 'Code sent')).toBe(false);

  await setField(renderer, 'Mobile number', '0754 000 111');
  await pressButton(renderer, 'Send recovery code');
  expect(containsText(renderer, 'Code sent')).toBe(true);
  // The confirmation names the number it actually went to, in E.164 form.
  expect(containsText(renderer, '+255 754 000 111')).toBe(true);

  // Back at sign-in, switching the route swaps the identifier field it asks for.
  await pressButton(renderer, 'Back to login');
  await pressButton(renderer, 'Sign in with email');
  expect(showsText(renderer, 'Mobile number')).toBe(false);
  expect(showsText(renderer, 'Email address')).toBe(true);
});

// ---------------------------------------------------------------------------
// Dashboard layout (card-led home) + the withdraw → Add Money relabel.
// ---------------------------------------------------------------------------

function hasButton(
  renderer: ReactTestRenderer.ReactTestRenderer,
  label: string,
) {
  return renderer.root
    .findAllByProps({ accessibilityLabel: label })
    .some(node => typeof node.props.onPress === 'function');
}

test('the dashboard offers four tabs and no withdrawal action', async () => {
  const renderer = await renderApp();
  await login(renderer);
  expect(hasButton(renderer, 'Home')).toBe(true);
  expect(hasButton(renderer, 'Payment')).toBe(true);
  expect(hasButton(renderer, 'Message')).toBe(true);
  expect(hasButton(renderer, 'Account')).toBe(true);
  // The action on this screen adds money, so it must not be labelled as taking money out.
  expect(hasButton(renderer, 'Withdraw')).toBe(false);
  expect(hasButton(renderer, 'Add money')).toBe(true);
});

test('the bottom tabs reach payment, message and account', async () => {
  const renderer = await renderApp();
  await login(renderer);
  await pressButton(renderer, 'Payment');
  expect(containsText(renderer, 'RECIPIENT DETAILS')).toBe(true);
  // A money-movement flow deliberately drops the tab bar, so the user cannot
  // wander off mid-transfer and lose the amount they typed.
  expect(hasButton(renderer, 'Message')).toBe(false);
  await pressButton(renderer, 'Go back');
  await pressButton(renderer, 'Message');
  expect(containsText(renderer, 'Notifications')).toBe(true);
  await pressButton(renderer, 'Account');
  expect(containsText(renderer, 'Log out')).toBe(true);
});

test('protected payments keep the dominant slot on the dashboard', async () => {
  const renderer = await renderApp();
  await login(renderer);
  // The hero band is the one large card on the screen, above recent activity.
  expect(hasButton(renderer, 'See protected payments')).toBe(true);
  expect(containsText(renderer, 'Nothing protected yet')).toBe(true);
  expect(containsText(renderer, 'only after you confirm it arrived')).toBe(true);
});

// ---------------------------------------------------------------------------
// Spending chart + grouped activity (dashboard pass 2).
// ---------------------------------------------------------------------------

test('the spending line plots the days that actually have spending', async () => {
  const renderer = await renderApp();
  await login(renderer);
  expect(containsText(renderer, 'SPENDING')).toBe(true);
  // Seeds: 20,000 bill + 75,000 sent + 80,000 withdrawal.
  expect(containsText(renderer, 'TZS 175,000')).toBe(true);
  expect(containsText(renderer, '3 payments out')).toBe(true);
  // Time axis gets one labelled point per recorded day, busiest day called out.
  expect(containsText(renderer, 'Today')).toBe(true);
  expect(containsText(renderer, 'Yesterday')).toBe(true);
  expect(containsText(renderer, 'TZS 95k')).toBe(true);
  // Today is 95,000 against yesterday's 80,000: the movement is stated, not decorated.
  expect(containsText(renderer, '19% vs yesterday')).toBe(true);
  // Value axis: the peak, its midpoint and zero.
  expect(containsText(renderer, '48k')).toBe(true);
  // The legend is share of outflow, rounded.
  expect(containsText(renderer, 'Withdrawn 46%')).toBe(true);
  expect(containsText(renderer, 'Sent 43%')).toBe(true);
});

test('tapping a point reads that day back and can be cleared', async () => {
  const renderer = await renderApp();
  await login(renderer);
  await pressButton(renderer, 'Spending on Yesterday: TZS 80,000');
  expect(containsText(renderer, 'YESTERDAY')).toBe(true);
  expect(containsText(renderer, 'TZS 80,000')).toBe(true);
  expect(containsText(renderer, '1 payment on this day')).toBe(true);
  expect(hasButton(renderer, 'All days')).toBe(true);
  await pressButton(renderer, 'All days');
  // Back to the aggregate, not stuck on the selected day.
  expect(containsText(renderer, 'TZS 175,000')).toBe(true);
  expect(hasButton(renderer, 'All days')).toBe(false);
});

test('the dashboard no longer offers the saved-provider panel', async () => {
  const renderer = await renderApp();
  await login(renderer);
  expect(hasButton(renderer, 'Pay TANESCO bill')).toBe(false);
  expect(hasButton(renderer, 'All bill payments')).toBe(false);
  expect(hasButton(renderer, 'Pay bills')).toBe(false);
  // Bills are still reachable, one level down.
  await pressButton(renderer, 'All services');
  expect(hasButton(renderer, 'Bill payments')).toBe(true);
});

test('recent activity groups by day and flags unsettled entries', async () => {
  const renderer = await renderApp();
  await login(renderer);
  expect(containsText(renderer, 'TODAY')).toBe(true);
  expect(containsText(renderer, 'YESTERDAY')).toBe(true);
  // The withdrawal is still Processing, and that has to be visible in the list.
  expect(containsText(renderer, 'PROCESSING')).toBe(true);
  await pressButton(renderer, 'Wallet withdrawal');
  expect(containsText(renderer, 'TX-28452')).toBe(true);
  // Outflow carries a minus on the detail screen too, matching the list.
  expect(containsText(renderer, '−TZS 80,000')).toBe(true);
});

test('a payment made now joins today instead of inventing a period', async () => {
  const renderer = await renderApp();
  await login(renderer);
  await pressButton(renderer, 'Send');
  await pressButton(renderer, 'Continue');
  await pressButton(renderer, 'Review transfer');
  await pressButton(renderer, 'Continue to confirmation');
  await pressButton(renderer, 'Send TZS 75,000');
  await pressButton(renderer, 'Back to home');
  // Outflow is now 175,000 + 75,000, and today's column absorbed the 'Just now' entry.
  expect(containsText(renderer, 'TZS 250,000')).toBe(true);
  expect(containsText(renderer, '170k')).toBe(true);
  expect(containsText(renderer, '4 payments out')).toBe(true);
});

/** Reads one numeric style entry off a rendered host node, through RN's style arrays. */
function styleValue(node: any, key: string): unknown {
  const entries: any[] = ([] as any[]).concat(node.props.style ?? []);
  for (const entry of entries) {
    if (entry && typeof entry === 'object' && entry[key] !== undefined) {
      return entry[key];
    }
  }
  return undefined;
}

test('the spending line is drawn from the plotted values', async () => {
  const renderer = await renderApp();
  await login(renderer);

  // The curve is a chain of short rotated bars: a flat stack of Views would mean no line at all.
  const segments = renderer.root.findAll(
    node =>
      typeof node.props.testID === 'string' &&
      (node.props.testID as string).startsWith('chart-segment-'),
  );
  expect(segments.length).toBeGreaterThan(4);
  segments.forEach(segment => {
    const width = styleValue(segment, 'width');
    const transform = styleValue(segment, 'transform') as
      | Array<{ rotate?: string }>
      | undefined;
    expect(typeof width).toBe('number');
    expect(width as number).toBeGreaterThan(0);
    expect(Array.isArray(transform)).toBe(true);
    expect(typeof transform?.[0]?.rotate).toBe('string');
  });

  // The fill sits under the line, and each day keeps its own point.
  const slabs = renderer.root.findAll(
    node =>
      typeof node.props.testID === 'string' &&
      (node.props.testID as string).startsWith('chart-area-'),
  );
  expect(slabs.length).toBeGreaterThan(4);

  const today = renderer.root.findAll(
    node => node.props.testID === 'chart-point-Today',
  )[0];
  const yesterday = renderer.root.findAll(
    node => node.props.testID === 'chart-point-Yesterday',
  )[0];
  // 95,000 on the y-axis must sit higher on screen than 80,000.
  expect(styleValue(today, 'top') as number).toBeLessThan(
    styleValue(yesterday, 'top') as number,
  );
});

test('the dashboard tile opens protected payments and never says escrow', async () => {
  const renderer = await renderApp();
  await login(renderer);
  expect(hasButton(renderer, 'Protected payment')).toBe(true);
  // The architecture document bars the word "escrow" from customer-facing copy: the tile is the
  // feature, named the way it may be named.
  expect(hasButton(renderer, 'Escrow')).toBe(false);
  expect(containsText(renderer, 'Escrow')).toBe(false);
  await pressButton(renderer, 'Protected payment');
  expect(containsText(renderer, 'Protected payments')).toBe(true);
});

test('dashboard marks are Font Awesome glyphs, not placeholder characters', async () => {
  const renderer = await renderApp();
  await login(renderer);
  const icons = renderer.root.findAll(node => node.props.testID === 'icon');
  expect(icons.length).toBeGreaterThan(8);
  icons.forEach(node => {
    expect(typeof node.props.children).toBe('string');
    // Font Awesome keeps its icons in the Private Use Area: E000-F8FF.
    expect(node.props.children.codePointAt(0)).toBeGreaterThanOrEqual(0xe000);
    expect(node.props.children.codePointAt(0)).toBeLessThanOrEqual(0xf8ff);
    expect(node.props.style).toEqual(
      expect.arrayContaining([expect.objectContaining({ fontFamily: expect.any(String) })]),
    );
  });
  const placeholders = renderer.root
    .findAllByType(Text)
    .map(node => node.props.children)
    .filter(
      child => typeof child === 'string' && '▤◫☺⌂◉◎♧▦⊞◷▣⚙◇↗'.includes(child),
    );
  expect(placeholders).toEqual([]);
});

test('every icon the app names exists in the bundled font subset', () => {
  const source = fs.readFileSync(
    require.resolve('../App.tsx'),
    'utf8',
  );
  const named = new Set<string>();
  for (const match of source.matchAll(/<Icon[^>]*name="([^"]+)"/g)) {
    named.add(match[1]);
  }
  // Names that reach Icon through a map or a ternary: the string literals they can resolve to.
  for (const match of source.matchAll(/'(home|card|chat|user|bell|eye|eyeOff|deposit|withdraw|send|receipt|shield|grid|clock|lock|sliders|check|chevron|close|wallet)'/g)) {
    named.add(match[1]);
  }
  expect(named.size).toBeGreaterThan(10);
  const missing = [...named].filter(name => !ICON_GLYPHS[name]);
  // A named icon with no glyph in the subset renders as an empty box on device.
  expect(missing).toEqual([]);
});

/**
 * Read the codepoints a TrueType font maps, straight from its cmap table.
 * Format 4 (segment mapping into the BMP) is what a subset of Font Awesome's Private Use Area
 * glyphs produces; format 12 is handled too in case the subsetter is rerun on a wider range.
 */
function mappedCodepoints(buffer: Buffer): number[] {
  const numTables = buffer.readUInt16BE(4);
  let cmap = 0;
  for (let i = 0; i < numTables; i++) {
    const record = 12 + 16 * i;
    if (buffer.toString('latin1', record, record + 4) === 'cmap') {
      cmap = buffer.readUInt32BE(record + 8);
    }
  }
  expect(cmap).toBeGreaterThan(0);
  const subtables = buffer.readUInt16BE(cmap + 2);
  const found: number[] = [];
  for (let i = 0; i < subtables; i++) {
    const offset = cmap + buffer.readUInt32BE(cmap + 4 + 8 * i + 4);
    const format = buffer.readUInt16BE(offset);
    if (format === 4) {
      const segX2 = buffer.readUInt16BE(offset + 6);
      const segments = segX2 / 2;
      for (let s = 0; s < segments; s++) {
        const end = buffer.readUInt16BE(offset + 14 + 2 * s);
        const start = buffer.readUInt16BE(offset + 16 + segX2 + 2 * s);
        const delta = buffer.readInt16BE(offset + 16 + 2 * segX2 + 2 * s);
        const range = buffer.readUInt16BE(offset + 16 + 3 * segX2 + 2 * s);
        if (range !== 0) {
          continue; // idRangeOffset submapping: not produced by our subset
        }
        for (let c = start; c <= Math.min(end, 0xffff) && c !== 0xffff; c++) {
          if ((c + delta) % 0x10000) {
            found.push(c);
          }
        }
      }
    } else if (format === 12) {
      const groups = buffer.readUInt32BE(offset + 12);
      for (let g = 0; g < groups; g++) {
        const base = offset + 16 + 12 * g;
        const start = buffer.readUInt32BE(base);
        const end = buffer.readUInt32BE(base + 4);
        for (let c = start; c <= end; c++) {
          found.push(c);
        }
      }
    }
  }
  return found;
}

test('every mapped icon is present in the bundled font subset', () => {
  const font = fs.readFileSync(path.join(__dirname, '..', 'assets', 'fonts', 'airlipa-fa7.ttf'));
  const supported = new Set(mappedCodepoints(font));
  const used = Object.values(ICON_GLYPHS).map(glyph => glyph.codePointAt(0) as number);
  expect(used.length).toBeGreaterThan(10);
  // A codepoint missing from the font renders as a box on device, and nothing in JS warns about it.
  expect(used.filter(cp => !supported.has(cp))).toEqual([]);
  // Font Awesome icons live in the Private Use Area, never in reachable text. The 7.x set runs
  // from E000 up, so a lower bound of F000 would reject the newer additions.
  used.forEach(cp => {
    expect(cp).toBeGreaterThanOrEqual(0xe000);
    expect(cp).toBeLessThanOrEqual(0xf8ff);
  });
});

test('the icon font is registered for both platforms', () => {
  const repo = path.join(__dirname, '..');
  const subset = path.join(repo, 'assets', 'fonts', 'airlipa-fa7.ttf');
  expect(fs.existsSync(subset)).toBe(true);
  // Android resolves fontFamily by asset file name.
  expect(
    fs.existsSync(path.join(repo, 'android', 'app', 'src', 'main', 'assets', 'fonts', 'airlipa-fa7.ttf')),
  ).toBe(true);
  // iOS: CoreText only sees a font the app bundle actually carries, so it needs the Info.plist
  // declaration AND a copy phase. A plist entry without the build-file reference is silent.
  const plist = fs.readFileSync(path.join(repo, 'ios', 'AirLipa', 'Info.plist'), 'utf8');
  expect(plist).toContain('UIAppFonts');
  expect(plist).toContain('airlipa-fa7.ttf');
  const pbx = fs.readFileSync(
    path.join(repo, 'ios', 'AirLipa.xcodeproj', 'project.pbxproj'),
    'utf8',
  );
  expect(pbx).toContain('airlipa-fa7.ttf */ = {isa = PBXFileReference');
  const resources = pbx.slice(
    pbx.indexOf('Begin PBXResourcesBuildPhase'),
    pbx.indexOf('End PBXResourcesBuildPhase'),
  );
  expect(resources).toMatch(/airlipa-fa7\.ttf in Resources/);
  // A subset, not the whole family: the full solid font is ~327 KB.
  expect(fs.statSync(subset).size).toBeLessThan(20_000);
  // The Android asset is a copy of the master, so the two must not drift apart.
  expect(
    fs.readFileSync(path.join(repo, 'android', 'app', 'src', 'main', 'assets', 'fonts', 'airlipa-fa7.ttf')),
  ).toEqual(fs.readFileSync(subset));
});
