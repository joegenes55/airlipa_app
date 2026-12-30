/**
 * @format
 */

import fs from 'fs';
import path from 'path';
import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import { ActivityIndicator, Image, Linking, ScrollView, Share, Text } from 'react-native';
import BlobUtil from 'react-native-blob-util';
import {
  DISCLAIMERS,
  INSTITUTION_TOKENS,
  assertSharePayloadSafe,
} from '../src/protectedPayment/share';
import App, { DOCKLESS_SCREENS, ICONS } from '../App';

jest.mock('react-native-safe-area-context', () =>
  require('react-native-safe-area-context/jest/mock').default,
);

jest.useFakeTimers();

/**
 * Seed timestamps are relative to the clock, not pinned to a date.
 *
 * The dashboard groups entries into 'Today' and 'Yesterday', so a fixture written as
 * '2026-12-28T06:24:00Z' starts reading as an old date the following morning and the suite fails on
 * the calendar rather than on the code.
 */
function hoursAgo(days: number, hour: number, minute: number): string {
  const when = new Date();
  when.setDate(when.getDate() - days);
  when.setHours(hour, minute, 0, 0);
  return when.toISOString();
}

const sandboxTransactions = [
  {
    id: 'TX-28491',
    title: 'TANESCO - LUKU',
    detail: 'Electricity bill',
    amount: 20000,
    fee: 0,
    kind: 'bill',
    status: 'Completed',
    date: 'Today, 9:24 AM',
    at: hoursAgo(0, 9, 24),
  },
  {
    id: 'TX-28487',
    title: 'Asha Mushi',
    detail: 'Bank transfer',
    amount: 75000,
    fee: 500,
    kind: 'sent',
    status: 'Completed',
    date: 'Today, 8:16 AM',
    at: hoursAgo(0, 8, 16),
  },
  {
    id: 'TX-28452',
    title: 'Wallet withdrawal',
    detail: 'NMB Bank',
    amount: 80000,
    fee: 0,
    kind: 'sent',
    status: 'Processing',
    date: 'Yesterday, 4:40 PM',
    at: hoursAgo(1, 16, 40),
  },
  {
    id: 'TX-28396',
    title: 'Payment from Juma',
    detail: 'Wallet transfer',
    amount: 125000,
    fee: 0,
    kind: 'deposit',
    status: 'Completed',
    date: 'Yesterday, 11:02 AM',
    at: hoursAgo(1, 11, 2),
  },
];

const apiResponse = (payload: unknown, status = 200) =>
  ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
  }) as Response;

let apiFetch: jest.SpyInstance;
/** Refuse the next sign-in the way the API refuses an account whose email is unconfirmed. */
let refuseLogin = false;
/** Answer the identity submission with the API's 'you are already verified' conflict. */
let identityAlreadyVerified = false;

beforeEach(() => {
  refuseLogin = false;
  identityAlreadyVerified = false;
  let balance = 482500;
  let transactions = [...sandboxTransactions];
  let user = {
    id: 1,
    name: 'Neema Joseph',
    email: 'neema@example.com',
    phone: '+255754000111',
  };
  /*
   * The API refuses a sign-in for an address that has not confirmed its code. The fixture account
   * is already verified, so sign-in works anywhere in the suite; the tests that need the refusal
   * empty this list first.
   */
  const verifiedEmails: string[] = ['+255754000111', 'neema@example.com'];
  let identitySubmission: Record<string, unknown> = {
    status: 'UNSUBMITTED',
    verified: false,
    can_submit: true,
  };
  /** The bell, as the server holds it: one unread and one already read. */
  let notifications = [
    {
      id: 12,
      type: 'payment',
      title: 'Money is protected',
      body: 'TZS 100,000 is held for "Refurbished laptop".',
      icon: '▣',
      data: { reference: 'PP-4F7K-2Q', state: 'FUNDED_PROTECTED' },
      read: false,
      read_at: null,
      at: new Date().toISOString(),
      date: '1 minute ago',
    },
    {
      id: 11,
      type: 'security',
      title: 'New device signed in',
      body: 'AirLipa on iPhone',
      icon: '⌾',
      data: {},
      read: true,
      read_at: new Date().toISOString(),
      at: new Date().toISOString(),
      date: 'Yesterday',
    },
  ];

  apiFetch = jest.spyOn(global, 'fetch').mockImplementation(async (input, init) => {
    const url = typeof input === 'string' ? input : input.toString();
    const body =
      typeof init?.body === 'string'
        ? (JSON.parse(init.body) as Record<string, string | number>)
        : {};
    const dashboard = () => ({
      user,
      wallet: { balance, currency: 'TZS' },
      transactions,
    });

    if (url.endsWith('/register')) {
      /*
       * The documented shape: one message, no token. The account is not usable until the emailed
       * code is confirmed, so the app has to sign in afterwards rather than assume a session.
       */
      balance = 0;
      transactions = [];
      user = {
        ...user,
        name: String(body.name),
        email: String(body.email),
        phone: String(body.phone),
      };
      return apiResponse(
        { message: 'If the address is eligible, an email verification code has been sent.' },
        201,
      );
    }
    if (url.endsWith('/verification/email/verify')) {
      verifiedEmails.push(String(body.email));
      return apiResponse({ message: 'Email verified.' });
    }
    if (url.endsWith('/identity')) {
      if (init?.method === 'POST' && identityAlreadyVerified) {
        return apiResponse(
          {
            message: 'This identity is already verified.',
            code: 'IDENTITY_ALREADY_VERIFIED',
          },
          409,
        );
      }
      if (init?.method === 'POST') {
        // Review is asynchronous in the fixture: the submission lands as PENDING, not VERIFIED.
        identitySubmission = {
          ...body,
          status: 'PENDING',
          verified: false,
          can_submit: false,
          national_id_masked: `••••${String(body.national_id ?? '').slice(-4)}`,
          submitted_at: '2026-12-30T09:00:00+00:00',
        };
        return apiResponse({ identity: identitySubmission }, 201);
      }
      return apiResponse({ identity: identitySubmission });
    }
    if (url.endsWith('/login')) {
      if (refuseLogin || !verifiedEmails.includes(String(body.identifier))) {
        return apiResponse(
          { message: 'Verify your email address first.', code: 'email_not_verified' },
          403,
        );
      }
      return apiResponse({ ...dashboard(), token: 'sandbox-test-token' });
    }
    if (url.endsWith('/profile')) {
      user = {
        ...user,
        name: String(body.name),
        email: String(body.email),
        phone: String(body.phone),
      };
      return apiResponse({ user });
    }
    if (url.endsWith('/logout')) {
      return apiResponse({ message: 'Signed out.' });
    }

    const unreadCount = () => notifications.filter(item => !item.read).length;
    if (url.endsWith('/notifications')) {
      return apiResponse({ notifications, unread: unreadCount() });
    }
    if (url.endsWith('/notifications/read-all')) {
      notifications = notifications.map(item => ({ ...item, read: true }));
      return apiResponse({ message: 'All notifications read.', unread: 0 });
    }
    const readMatch = url.match(/\/notifications\/(\d+)\/read$/);
    if (readMatch !== null) {
      const id = Number(readMatch[1]);
      notifications = notifications.map(item =>
        item.id === id ? { ...item, read: true, read_at: new Date().toISOString() } : item,
      );
      return apiResponse({
        notification: notifications.find(item => item.id === id),
        unread: unreadCount(),
      });
    }

    const kind = url.endsWith('/wallet/deposits')
      ? 'deposit'
      : url.endsWith('/wallet/transfers')
        ? 'sent'
        : url.endsWith('/wallet/bills')
          ? 'bill'
          : null;
    if (kind !== null) {
      const amount = Number(body.amount);
      const fee =
        kind === 'bill'
          ? 500
          : kind === 'sent'
            ? body.channel === 'bank'
              ? 500
              : Math.min(1200, Math.max(50, Math.round(amount / 100)))
            : 0;
      if (kind !== 'deposit' && balance < amount + fee) {
        return apiResponse(
          {
            message: 'The given data was invalid.',
            errors: { amount: ['Insufficient sandbox wallet balance.'] },
          },
          422,
        );
      }
      balance += kind === 'deposit' ? amount : -(amount + fee);
      const transaction = {
        id: `TX-${transactions.length + 30000}`,
        title:
          kind === 'deposit'
            ? 'Wallet top-up'
            : kind === 'bill'
              ? String(body.provider)
              : String(body.recipient),
        detail:
          kind === 'deposit'
            ? `${String(body.provider)} · Sandbox top-up`
            : kind === 'bill'
              ? `Sandbox bill payment · ••••${String(body.reference).slice(-4)}`
              : `${String(body.provider)} · ${
                  body.channel === 'bank' ? 'Bank transfer' : 'Mobile wallet'
                }`,
        amount,
        fee,
        kind,
        status: 'Simulated',
        date: 'Just now',
        // Relative to the clock for the same reason the seeds are: this entry has to land in
        // 'Today' whatever day the suite runs on.
        at: new Date().toISOString(),
      };
      transactions = [transaction, ...transactions];
      return apiResponse({ transaction, wallet: { balance, currency: 'TZS' } }, 201);
    }

    return apiResponse(dashboard());
  });
});

afterEach(() => {
  apiFetch.mockRestore();
});

async function renderApp() {
  let renderer: ReactTestRenderer.ReactTestRenderer | undefined;
  await ReactTestRenderer.act(() => {
    renderer = ReactTestRenderer.create(<App />);
  });
  return renderer!;
}

/**
 * Let an action that draws a spinner finish.
 *
 * A button that is working holds the spinner for a moment so the user can see it (see
 * `WORK_FEEDBACK_FLOOR_MS`); under fake timers that moment only passes when the test advances them, so
 * every press does it. Harmless for buttons that do nothing asynchronous.
 */
async function settleWorkingAction() {
  await ReactTestRenderer.act(async () => {
    jest.advanceTimersByTime(1000);
    for (let tick = 0; tick < 12; tick += 1) {
      await Promise.resolve();
    }
  });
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
  await settleWorkingAction();
}

/** Press a control and let the async work it starts finish, so a handler's state lands. */
async function pressAndSettle(
  renderer: ReactTestRenderer.ReactTestRenderer,
  label: string,
) {
  const button = renderer.root
    .findAllByProps({ accessibilityLabel: label })
    .find(node => typeof node.props.onPress === 'function');
  expect(button).toBeDefined();
  await ReactTestRenderer.act(async () => {
    button!.props.onPress();
    for (let tick = 0; tick < 12; tick += 1) {
      await Promise.resolve();
    }
  });
  await settleWorkingAction();
}

/** The picker's contents, spelled out here so a bank dropped from the list is a test failure. */
const TRANSFER_BANK_NAMES = [
  'NMB Bank',
  'CRDB Bank',
  'National Bank of Commerce',
  'Stanbic Bank',
  'KCB Bank',
  'Azania Bank',
];

/** Step 1 filled as a mobile-money transfer: name, operator, number. */
async function fillMobileRecipient(
  renderer: ReactTestRenderer.ReactTestRenderer,
  name = 'Asha Mushi',
  number = '0754 000 222',
) {
  await setField(renderer, 'Recipient full name', name);
  await pressButton(renderer, 'M-PESA');
  await setField(renderer, 'M-PESA number', number);
  await pressButton(renderer, 'Continue');
}

/** Step 1 filled as a bank transfer: name, bank from the picker, account number. */
async function fillBankRecipient(
  renderer: ReactTestRenderer.ReactTestRenderer,
  name = 'Asha Mushi',
  bank = 'NMB Bank',
  account = '0123 4567 890',
) {
  await setField(renderer, 'Recipient full name', name);
  await pressButton(renderer, 'Bank account');
  await pressButton(renderer, 'Select a bank');
  await pressButton(renderer, bank);
  await setField(renderer, 'Account number', account);
  await pressButton(renderer, 'Continue');
}

/** Types a six-digit one-time code into the numbered boxes of a confirm step. */
async function typeOtp(
  renderer: ReactTestRenderer.ReactTestRenderer,
  prefix: string,
) {
  for (let index = 1; index <= 6; index += 1) {
    await setField(renderer, `${prefix} ${index}`, String(index));
  }
}

/** All the way through a transfer, to the receipt. */
async function toTransferReceipt(renderer: ReactTestRenderer.ReactTestRenderer) {
  await login(renderer);
  await pressButton(renderer, 'Send');
  await fillMobileRecipient(renderer);
  await pressButton(renderer, 'Review transfer');
  await pressButton(renderer, 'Continue to confirmation');
  await typeOtp(renderer, 'Transfer code digit');
  await pressAndSettle(renderer, 'Send TZS 75,000');
  expect(showsText(renderer, 'Sandbox transfer recorded')).toBe(true);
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

function amountInputField(renderer: ReactTestRenderer.ReactTestRenderer) {
  const input = renderer.root
    .findAllByProps({ accessibilityLabel: 'Amount in Tanzanian shillings' })
    .find(node => typeof node.props.onChangeText === 'function');
  expect(input).toBeDefined();
  return input!;
}

function inputValue(
  renderer: ReactTestRenderer.ReactTestRenderer,
  label: string,
): string {
  const input = renderer.root
    .findAllByProps({ accessibilityLabel: label })
    .find(node => typeof node.props.onChangeText === 'function');
  expect(input).toBeDefined();
  return (input!.props.value ?? '') as string;
}

function hasInput(
  renderer: ReactTestRenderer.ReactTestRenderer,
  label: string,
): boolean {
  return renderer.root
    .findAllByProps({ accessibilityLabel: label })
    .some(node => typeof node.props.onChangeText === 'function');
}

function pressableWithLabel(
  renderer: ReactTestRenderer.ReactTestRenderer,
  label: string,
) {
  return renderer.root
    .findAllByProps({ accessibilityLabel: label })
    .find(node => typeof node.props.onPress === 'function');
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

/**
 * The dock's own strings, subtracted from the page.
 *
 * The dock is chrome rather than content, so a sweep for wording the customer must not read on a
 * given screen (the escrow rule, for one) has to ignore the four navigation labels it adds.
 */
function renderedTextsOutsideDock(
  renderer: ReactTestRenderer.ReactTestRenderer,
): string[] {
  const dock = hostNodes(renderer, 'quick-dock')[0];
  if (!dock) {
    return renderedTexts(renderer);
  }
  const dockText = new Set(
    dock.findAllByType(Text).map(node => String(node.props.children)),
  );
  return renderedTexts(renderer).filter(text => !dockText.has(text));
}

async function goToLogin(renderer: ReactTestRenderer.ReactTestRenderer) {
  await pressButton(renderer, 'Continue to AirLipa');
  await pressButton(renderer, 'I already have an account');
}

async function completeRegistration(renderer: ReactTestRenderer.ReactTestRenderer) {
  await pressButton(renderer, 'Create an account');
  await setField(renderer, 'Full name', 'Neema Joseph');
  await setField(renderer, 'Mobile number', '0754 000 111');
  await setField(renderer, 'Email address', 'neema@example.com');
  await setField(renderer, 'Password', 'password123');
  await setField(renderer, 'Confirm password', 'password123');
  await pressAndSettle(renderer, 'Create account');
  for (let index = 1; index <= 6; index += 1) {
    await setField(renderer, `Verification code digit ${index}`, '1');
  }
  await pressButton(renderer, 'Verify account');
  // The identity gate is the API's: it will not accept a submission without these three fields.
  await setField(renderer, 'National ID number', '19900101-12345-67890-12');
  await setField(renderer, 'Date of birth', '01 / 01 / 1990');
}

test('renders correctly', async () => {
  await renderApp();
});

test('creates an API account and opens sandbox verification', async () => {
  const renderer = await renderApp();
  await pressButton(renderer, 'Continue to AirLipa');
  await pressButton(renderer, 'Create an account');
  await setField(renderer, 'Full name', 'Neema Joseph');
  await setField(renderer, 'Mobile number', '0754 000 111');
  await setField(renderer, 'Email address', 'neema@example.com');
  await setField(renderer, 'Password', 'password123');
  await setField(renderer, 'Confirm password', 'password123');
  await pressAndSettle(renderer, 'Create account');
  expect(showsText(renderer, 'Sandbox verification')).toBe(true);
  expect(containsText(renderer, 'no SMS or email is sent')).toBe(true);
});

test('logs in and opens the wallet dashboard', async () => {
  const renderer = await renderApp();
  await login(renderer);
  expect(containsText(renderer, 'Habari, Neema')).toBe(true);
  // The dashboard renders the balance inside an interpolated line, so match on the fragment.
  expect(containsText(renderer, 'TZS 482,500')).toBe(true);
});

test('loads and saves profile fields through the API', async () => {
  const renderer = await renderApp();
  await login(renderer);
  await pressButton(renderer, 'Account');
  await pressButton(renderer, 'Personal information');
  await setField(renderer, 'Full name', 'Neema Updated');
  await setField(renderer, 'Email address', 'updated@example.com');
  await setField(renderer, 'Phone number', '0713 004 551');
  await pressAndSettle(renderer, 'Save changes');

  expect(showsText(renderer, 'Neema Updated')).toBe(true);
  expect(apiFetch).toHaveBeenCalledWith(
    expect.stringContaining('/profile'),
    expect.objectContaining({
      method: 'PUT',
      body: JSON.stringify({
        name: 'Neema Updated',
        email: 'updated@example.com',
        phone: '+255713004551',
      }),
    }),
  );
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

test('the emailed code goes to the API, and the account signs in behind it', async () => {
  const renderer = await renderApp();
  await goToLogin(renderer);
  await completeRegistration(renderer);

  // The code is checked by the server; the screen used to believe any six digits.
  expect(apiFetch).toHaveBeenCalledWith(
    expect.stringContaining('/verification/email/verify'),
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ email: 'neema@example.com', code: '111111' }),
    }),
  );
  /*
   * Registration hands back no token — the account is not usable until the address is confirmed —
   * so the sign-in that follows the code is what makes the identity submission possible.
   */
  expect(apiFetch).toHaveBeenCalledWith(
    expect.stringContaining('/login'),
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({
        identifier: 'neema@example.com',
        password: 'password123',
        device_name: 'AirLipa on iPhone',
        platform: 'ios',
      }),
    }),
  );
  expect(showsText(renderer, 'Verify your identity')).toBe(true);
});

test('the identity submission is the API document, with the date the API expects', async () => {
  const renderer = await renderApp();
  await goToLogin(renderer);
  await completeRegistration(renderer);
  await pressButton(renderer, 'Submit for verification');

  expect(apiFetch).toHaveBeenCalledWith(
    expect.stringContaining('/identity'),
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({
        full_name: 'Neema Joseph',
        // Typed as DD / MM / YYYY and sent as ISO; the server stores a date, not a guess.
        national_id: '19900101-12345-67890-12',
        date_of_birth: '1990-01-01',
        document_type: 'NATIONAL_ID',
      }),
    }),
  );
  // The fixture answers PENDING: review is asynchronous, and the screen says so.
  expect(showsText(renderer, 'Verification in review')).toBe(true);
  expect(containsText(renderer, 'UNDER REVIEW')).toBe(true);
});

test('a verified identity is reported as verified rather than left under review', async () => {
  const renderer = await renderApp();
  await goToLogin(renderer);
  await completeRegistration(renderer);
  identityAlreadyVerified = true;
  await pressButton(renderer, 'Submit for verification');

  // 409 IDENTITY_ALREADY_VERIFIED is not a failure to show: the person is verified.
  expect(showsText(renderer, 'Identity verified')).toBe(true);
  expect(containsText(renderer, 'Protected payments are unlocked')).toBe(true);
});

test('an account that has not confirmed its email is sent to the code screen, not told it is wrong', async () => {
  refuseLogin = true;
  const renderer = await renderApp();
  await login(renderer);

  expect(containsText(renderer, 'Habari, Neema')).toBe(false);
  // A refusal the person can act on: the code screen, not "wrong password".
  expect(showsText(renderer, 'Sandbox verification')).toBe(true);
  expect(containsText(renderer, 'wrong password')).toBe(false);
});

test('the identity run does not leave a second session behind', async () => {
  const renderer = await renderApp();
  await goToLogin(renderer);
  await completeRegistration(renderer);
  await pressButton(renderer, 'Submit for verification');
  await pressButton(renderer, 'Continue to login');

  // The token borrowed for the submission is revoked on the way out, so the trusted-device list
  // does not gain an entry for every account that is created.
  expect(apiFetch).toHaveBeenCalledWith(
    expect.stringContaining('/logout'),
    expect.objectContaining({ method: 'POST' }),
  );
});

test('sends a transfer through review and confirmation', async () => {
  const renderer = await renderApp();
  await toTransferReceipt(renderer);
  // The record says who it went to and where, and the wallet paid the fee as well as the amount.
  expect(containsText(renderer, 'Sent to')).toBe(true);
  expect(containsText(renderer, 'Asha Mushi')).toBe(true);
});

test('the step track carries the position and the header stops echoing it', async () => {
  const renderer = await renderApp();
  await login(renderer);
  await pressButton(renderer, 'Send');
  // The header reads '1 / 4 · RECIPIENT'. Echoing the same fraction inside the page, in different
  // words, looked like a rendering bug, so the track under it now shows position instead.
  expect(containsText(renderer, '1 / 4 · RECIPIENT DETAILS')).toBe(false);
  expect(containsText(renderer, 'RECIPIENT DETAILS')).toBe(true);
  expect(hostNodes(renderer, 'step-progress').length).toBe(1);
  expect(hostNodes(renderer, 'step-progress')[0].props.children.length).toBe(4);
  expect(
    renderer.root.findAllByProps({ accessibilityLabel: 'Step 1 of 4' }).length,
  ).toBeGreaterThan(0);
});

test('the bank list closes its last row flush, without a divider on the curve', async () => {
  const renderer = await renderApp();
  await login(renderer);
  await pressButton(renderer, 'Send');
  await pressButton(renderer, 'Bank account');
  await pressButton(renderer, 'Select a bank');
  const rows = renderer.root
    .findAll(
      node =>
        typeof node.props.onPress === 'function' &&
        TRANSFER_BANK_NAMES.includes(node.props.accessibilityLabel),
    );
  expect(rows.length).toBe(6);
  // Not `styleValue`: a Pressable's style is a function of press state, and the resolved array is
  // merged last-one-wins, which is the whole point of appending the last-row style.
  const borderBottom = (row: any): unknown => {
    const raw = typeof row.props.style === 'function' ? row.props.style({ pressed: false }) : row.props.style;
    let value: unknown;
    for (const entry of ([] as any[]).concat(raw ?? [])) {
      if (entry && typeof entry === 'object' && entry.borderBottomWidth !== undefined) {
        value = entry.borderBottomWidth;
      }
    }
    return value;
  };
  const widths = rows.map(borderBottom);
  // Every row divides from the next except the last, which meets the container's rounded corner.
  expect(widths.filter(value => value === 0).length).toBe(1);
  expect(widths[widths.length - 1]).toBe(0);
  expect(widths.slice(0, 5).every(value => typeof value === 'number' && value > 0)).toBe(true);
});

/**
 * The destination picker and the PD-02 list are one rule kept in two places, so this is the seam that
 * holds them together: every name a user can choose as a destination must be a name the redactor
 * recognises, because the ledger stores it verbatim and a receipt carries it out of the app.
 *
 * Reading the tables out of the source is deliberate. Exporting them for the test would let a name be
 * added to a copy the app does not render.
 */
test('every destination the send form can name is a destination the payload rules know', () => {
  const source = fs.readFileSync(require.resolve('../App.tsx'), 'utf8');
  const names: string[] = [];
  for (const marker of ['const TRANSFER_BANKS', 'const DEPOSIT_PROVIDERS']) {
    const start = source.indexOf(marker);
    expect(start).toBeGreaterThan(-1);
    const block = source.slice(start, source.indexOf('];', start));
    for (const match of block.matchAll(/name: '([^']+)'/g)) {
      names.push(match[1]);
    }
  }
  expect(names.length).toBeGreaterThanOrEqual(10);
  const unguarded = names.filter(name => !INSTITUTION_TOKENS.test(name));
  expect(unguarded).toEqual([]);
});

test('the send form opens on mobile money and asks for a name, an operator and a number', async () => {
  const renderer = await renderApp();
  await login(renderer);
  await pressButton(renderer, 'Send');
  // Two lanes, one of them selected: the tabs are the first decision on the screen.
  expect(hostNodes(renderer, 'send-channel-tabs').length).toBe(1);
  expect(hasButton(renderer, 'Mobile money')).toBe(true);
  expect(hasButton(renderer, 'Bank account')).toBe(true);
  const mobile = pressableWithLabel(renderer, 'Mobile money');
  expect(mobile?.props.accessibilityState?.selected).toBe(true);
  // Nothing about the destination is prefilled. A half-sent form is the wrong thing to show first.
  expect(inputValue(renderer, 'Recipient full name')).toBe('');
  expect(hasInput(renderer, 'Account number')).toBe(false);
  // The number belongs to an operator, and no operator is chosen yet, so it is not asked for.
  expect(hasInput(renderer, 'M-PESA number')).toBe(false);
  expect(hostNodes(renderer, 'send-destination-gap').length).toBe(1);
});

test('the bank tab swaps the wallet fields for bank details and keeps the name', async () => {
  const renderer = await renderApp();
  await login(renderer);
  await pressButton(renderer, 'Send');
  await setField(renderer, 'Recipient full name', 'Asha Mushi');
  await pressButton(renderer, 'M-PESA');
  expect(hasInput(renderer, 'M-PESA number')).toBe(true);

  await pressButton(renderer, 'Bank account');
  const bank = pressableWithLabel(renderer, 'Bank account');
  expect(bank?.props.accessibilityState?.selected).toBe(true);
  // The wallet's operator grid and number are gone; the bank's fields are in their place.
  expect(hasInput(renderer, 'M-PESA number')).toBe(false);
  expect(hostNodes(renderer, 'send-providers').length).toBe(0);
  expect(hasInput(renderer, 'Account number')).toBe(true);
  // What was typed for the name survives the switch - it is the same recipient either way.
  expect(inputValue(renderer, 'Recipient full name')).toBe('Asha Mushi');
});

test('the bank picker lists the banks once and marks the chosen one', async () => {
  const renderer = await renderApp();
  await login(renderer);
  await pressButton(renderer, 'Send');
  await pressButton(renderer, 'Bank account');
  // Closed by default: an always-open list of banks would push the amount off the screen.
  expect(hostNodes(renderer, 'send-bank-list').length).toBe(0);
  await pressButton(renderer, 'Select a bank');
  expect(hostNodes(renderer, 'send-bank-list').length).toBe(1);
  const names = ['NMB Bank', 'CRDB Bank', 'National Bank of Commerce', 'Stanbic Bank', 'KCB Bank', 'Azania Bank'];
  for (const name of names) {
    expect(hasButton(renderer, name)).toBe(true);
  }
  await pressButton(renderer, 'CRDB Bank');
  // Chosen means closed and confirmed: the trigger now carries the name.
  expect(hostNodes(renderer, 'send-bank-list').length).toBe(0);
  expect(containsText(renderer, 'CRDB Bank')).toBe(true);
});

test('account numbers are typed as digits and read in groups', async () => {
  const renderer = await renderApp();
  await login(renderer);
  await pressButton(renderer, 'Send');
  await pressButton(renderer, 'Bank account');
  await pressButton(renderer, 'Select a bank');
  await pressButton(renderer, 'NMB Bank');
  await setField(renderer, 'Account number', '0123x45-6789');
  // Grouping is display only, exactly like the amount field: the validators read digits.
  expect(inputValue(renderer, 'Account number')).toBe('0123 4567 89');
});

test('an incomplete destination cannot be continued, and says what is missing', async () => {
  const renderer = await renderApp();
  await login(renderer);
  await pressButton(renderer, 'Send');
  // Nothing at all.
  await pressButton(renderer, 'Continue');
  expect(hostNodes(renderer, 'send-error').length).toBe(1);
  expect(containsText(renderer, 'full name')).toBe(true);
  expect(containsText(renderer, '2 / 4 · AMOUNT')).toBe(false);

  // A name, no operator: the tabs are answered, the wallet is not.
  await setField(renderer, 'Recipient full name', 'Asha Mushi');
  await pressButton(renderer, 'Continue');
  expect(containsText(renderer, 'Pick which operator holds their wallet')).toBe(true);

  // An operator but no number.
  await pressButton(renderer, 'M-PESA');
  await pressButton(renderer, 'Continue');
  expect(containsText(renderer, 'Enter the M-PESA number to send to')).toBe(true);

  // A number that cannot receive anything, refused with the same validator sign-up uses.
  await setField(renderer, 'M-PESA number', '0123456');
  await pressButton(renderer, 'Continue');
  expect(containsText(renderer, 'That is not a Tanzanian mobile number')).toBe(true);
  expect(containsText(renderer, '2 / 4 · AMOUNT')).toBe(false);
});

test('a bank transfer without a bank or a full account number is refused', async () => {
  const renderer = await renderApp();
  await login(renderer);
  await pressButton(renderer, 'Send');
  await fillBankRecipient(renderer, 'Asha Mushi', 'NMB Bank', '');
  // (the name/bank taps inside the helper happen before the empty account is pressed)
  expect(containsText(renderer, 'Enter the full account number')).toBe(true);

  await setField(renderer, 'Account number', '1234567');
  await pressButton(renderer, 'Continue');
  expect(containsText(renderer, 'Enter the full account number')).toBe(true);
  expect(containsText(renderer, '2 / 4 · AMOUNT')).toBe(false);
});

test('the amount step shows the destination by mark and number, not by naming its logo', async () => {
  const renderer = await renderApp();
  await login(renderer);
  await pressButton(renderer, 'Send');
  await fillMobileRecipient(renderer);
  expect(hostNodes(renderer, 'send-destination-chip').length).toBe(1);
  const marks = hostNodes(renderer, 'send-destination-logo');
  expect(marks.length).toBe(1);
  expect(marks[0].props.accessibilityLabel).toBe('M-PESA logo');
  expect(containsText(renderer, '+255 754 000 222')).toBe(true);
  // The mark is the brand; the same words printed beside it are the logo, twice.
  expect(containsText(renderer, 'M-PESA \u00b7')).toBe(false);
});

test('the transfer fee is charged on top of the amount and shown while it is typed', async () => {
  const renderer = await renderApp();
  await login(renderer);
  await pressButton(renderer, 'Send');
  await fillMobileRecipient(renderer);
  // 75,000 into a mobile wallet: 1% is 750, and the total is what leaves the wallet.
  expect(hostNodes(renderer, 'send-cost').length).toBe(1);
  expect(containsText(renderer, 'You send')).toBe(true);
  expect(containsText(renderer, 'TZS 750')).toBe(true);
  expect(containsText(renderer, 'TZS 75,750')).toBe(true);
  // The consequence is stated as an arithmetical fact, not a reassurance.
  expect(containsText(renderer, 'Wallet after this: TZS 406,750')).toBe(true);
});

test('a bank transfer carries a flat fee instead of a percentage', async () => {
  const renderer = await renderApp();
  await login(renderer);
  await pressButton(renderer, 'Send');
  await fillBankRecipient(renderer);
  expect(containsText(renderer, 'TZS 500')).toBe(true);
  expect(containsText(renderer, 'TZS 75,500')).toBe(true);
});

test('sending more than the wallet holds is refused before the review step', async () => {
  const renderer = await renderApp();
  await login(renderer);
  await pressButton(renderer, 'Send');
  await fillMobileRecipient(renderer);
  await setField(renderer, 'Amount in Tanzanian shillings', '600000');
  // 600,000 + a 1,200 fee (the cap) against a 482,500 wallet.
  expect(containsText(renderer, 'over what your wallet holds')).toBe(true);
  await pressButton(renderer, 'Review transfer');
  expect(containsText(renderer, 'Add money or send less')).toBe(true);
  expect(containsText(renderer, '3 / 4 · REVIEW')).toBe(false);
});

test('a transfer below the minimum is refused', async () => {
  const renderer = await renderApp();
  await login(renderer);
  await pressButton(renderer, 'Send');
  await fillMobileRecipient(renderer);
  await setField(renderer, 'Amount in Tanzanian shillings', '500');
  await pressButton(renderer, 'Review transfer');
  expect(containsText(renderer, 'Enter an amount of TZS 1,000 or more')).toBe(true);
});

test('the transfer is authorised with a one-time code, not the app PIN', async () => {
  const renderer = await renderApp();
  await login(renderer);
  await pressButton(renderer, 'Send');
  await fillMobileRecipient(renderer);
  await pressButton(renderer, 'Review transfer');
  await pressButton(renderer, 'Continue to confirmation');
  for (let index = 1; index <= 6; index += 1) {
    expect(hasInput(renderer, `Transfer code digit ${index}`)).toBe(true);
  }
  // The PIN unlocks the app; it is not evidence this transfer was approved.
  expect(hasInput(renderer, 'AirLipa PIN')).toBe(false);
  expect(containsText(renderer, 'Enter your PIN')).toBe(false);
  // The code is addressed to the account holder's own number, formatted, and the fee is named.
  expect(containsText(renderer, 'no SMS is sent')).toBe(true);
  expect(containsText(renderer, 'TZS 75,750 leaves your wallet, including a TZS 750 fee')).toBe(true);
  // An empty code is refused rather than sent.
  await pressButton(renderer, 'Send TZS 75,000');
  expect(containsText(renderer, 'Enter the 6-digit code to continue')).toBe(true);
  expect(showsText(renderer, 'Sandbox transfer recorded')).toBe(false);
  // Non-digits and over-long input are refused per box.
  await setField(renderer, 'Transfer code digit 1', '12a3');
  expect(inputValue(renderer, 'Transfer code digit 1')).toBe('3');
  await pressButton(renderer, 'Resend code');
  expect(containsText(renderer, 'Sandbox mode does not send verification codes')).toBe(true);
  expect(inputValue(renderer, 'Transfer code digit 1')).toBe('');
});

test('the review step marks the destination with the operator logo, not its name', async () => {
  const renderer = await renderApp();
  await login(renderer);
  await pressButton(renderer, 'Send');
  await fillMobileRecipient(renderer);
  await pressButton(renderer, 'Review transfer');
  const marks = hostNodes(renderer, 'summary-logo');
  expect(marks.length).toBe(1);
  expect(marks[0].props.accessibilityLabel).toBe('M-PESA logo');
  expect(containsText(renderer, 'Mobile money')).toBe(true);
  expect(containsText(renderer, '+255 754 000 222')).toBe(true);
  // No row claims a mobile wallet is a 'Bank'.
  expect(containsText(renderer, 'Mobile wallet')).toBe(false);
  expect(containsText(renderer, 'Account number')).toBe(false);
});

test('a bank review row carries the bank tile instead of a logo image', async () => {
  const renderer = await renderApp();
  await login(renderer);
  await pressButton(renderer, 'Send');
  await fillBankRecipient(renderer, 'Asha Mushi', 'CRDB Bank');
  await pressButton(renderer, 'Review transfer');
  // No artwork is licensed for banks, so the same slot prints their acronym instead.
  expect(hostNodes(renderer, 'summary-logo').length).toBe(0);
  const tiles = hostNodes(renderer, 'summary-monogram');
  expect(tiles.length).toBe(1);
  const flatten = (children: unknown): string =>
    Array.isArray(children) ? children.map(flatten).join('') : String(children ?? '');
  expect(flatten(tiles[0].props.children)).toBe('CRDB');
  expect(containsText(renderer, '0123 4567 890')).toBe(true);
});

test('a transfer to a bank spelled out in full is still redacted on the PDF', async () => {
  const renderer = await renderApp();
  await login(renderer);
  await pressButton(renderer, 'Send');
  // NBC is the case the acronym list missed: the ledger stores 'National Bank of Commerce', and a
  // pattern built out of acronyms alone let the full name walk straight out of the app.
  await fillBankRecipient(renderer, 'Asha Mushi', 'National Bank of Commerce');
  await pressButton(renderer, 'Review transfer');
  expect(containsText(renderer, 'National Bank of Commerce')).toBe(true);
  await pressButton(renderer, 'Continue to confirmation');
  await typeOtp(renderer, 'Transfer code digit');
  await pressAndSettle(renderer, 'Send TZS 75,000');
  await pressAndSettle(renderer, 'Download receipt as PDF');
  const write = BlobUtil.fs.writeFile as unknown as jest.Mock;
  const pdf = String.fromCharCode(...(write.mock.calls[0][1] as number[]));
  expect(pdf).not.toMatch(/National Bank of Commerce/i);
  expect(pdf).not.toMatch(/\bNBC\b/i);
  expect(pdf).toContain('a partner institution');
});

test('a saved beneficiary opens the form already filled for its own channel', async () => {
  const renderer = await renderApp();
  await login(renderer);
  // Account -> Wallet & beneficiaries is where the saved people live.
  await pressButton(renderer, 'Account');
  await pressButton(renderer, 'Wallet & beneficiaries');
  await pressButton(renderer, 'Juma Ally');
  expect(inputValue(renderer, 'Recipient full name')).toBe('Juma Ally');
  expect(pressableWithLabel(renderer, 'Mobile money')?.props.accessibilityState?.selected).toBe(true);
  expect(inputValue(renderer, 'M-PESA number')).toBe('0754 000 111');
  await pressButton(renderer, 'Continue');
  expect(containsText(renderer, 'Juma Ally')).toBe(true);
});

test('adds money from a tapped provider and shows a top-up receipt', async () => {
  const renderer = await renderApp();
  await login(renderer);
  await pressButton(renderer, 'Add money');
  await pressButton(renderer, 'M-PESA');
  await setField(renderer, 'M-PESA number', '0754000111');
  await setField(renderer, 'Amount in Tanzanian shillings', '50000');
  await pressButton(renderer, 'Continue');
  expect(containsText(renderer, 'Wallet after this')).toBe(true);
  // The provider that was tapped is carried as its logo beside the formatted wallet number, not as
  // the operator's name: the mark is what the user matched on the previous screen.
  expect(containsText(renderer, 'Coming from')).toBe(true);
  expect(containsText(renderer, '+255 754 000 111')).toBe(true);
  expect(containsText(renderer, 'M-PESA ·')).toBe(false);
  expect(hostNodes(renderer, 'summary-logo').length).toBe(1);
  // A top-up must have no fee and must not claim to move protected money.
  expect(containsText(renderer, 'TZS 0')).toBe(true);
  await pressButton(renderer, 'Continue');
  // Step 3 is an OTP, so an empty code must not be able to commit the top-up.
  await pressButton(renderer, 'Add TZS 50,000');
  expect(containsText(renderer, 'Enter the 6-digit code to continue')).toBe(true);
  expect(containsText(renderer, 'Money added')).toBe(false);
  for (let index = 1; index <= 6; index += 1) {
    await setField(renderer, `Top-up code digit ${index}`, '1');
  }
  await pressAndSettle(renderer, 'Add TZS 50,000');
  expect(showsText(renderer, 'Sandbox top-up recorded')).toBe(true);
  await pressButton(renderer, 'Back to home');
  // The balance went up by the top-up, not down.
  expect(containsText(renderer, 'TZS 532,500')).toBe(true);
  // The ledger row names the chosen provider as its detail.
  expect(containsText(renderer, 'Wallet top-up')).toBe(true);
});

test('refuses a top-up below the minimum without changing the balance', async () => {
  const renderer = await renderApp();
  await login(renderer);
  await pressButton(renderer, 'Add money');
  await pressButton(renderer, 'Airtel Money');
  await setField(renderer, 'Airtel Money number', '0754 000 111');
  await setField(renderer, 'Amount in Tanzanian shillings', '500');
  await pressButton(renderer, 'Continue');
  expect(containsText(renderer, 'Enter an amount of TZS 1,000 or more')).toBe(true);
  // Rejected before the review step, so nothing was committed to the ledger.
  expect(containsText(renderer, '2 / 3 · REVIEW')).toBe(false);
  await pressButton(renderer, 'Go back');
  expect(containsText(renderer, 'TZS 482,500')).toBe(true);
});

test('the top-up source is four tappable providers, never a typed field', async () => {
  const renderer = await renderApp();
  await login(renderer);
  await pressButton(renderer, 'Add money');
  for (const name of ['Airtel Money', 'M-PESA', 'Mix by YAS', 'HaloPesa']) {
    const tile = pressableWithLabel(renderer, name);
    expect(tile).toBeDefined();
    // Nothing is pre-selected: a default provider would be a guess about where the user's money lives.
    expect(tile!.props.accessibilityState).toEqual({ selected: false });
  }
  // The two inputs this screen used to have are gone, along with the sentence that explained them.
  expect(hasInput(renderer, 'Money from')).toBe(false);
  expect(hasInput(renderer, 'Account or mobile number')).toBe(false);
  expect(containsText(renderer, 'Choose the account the money comes from')).toBe(false);
  expect(containsText(renderer, 'How long it takes')).toBe(false);
  // Pressing on without a provider is refused here, not on the next screen.
  await pressButton(renderer, 'Continue');
  expect(containsText(renderer, 'Pick which provider you are adding money from')).toBe(true);
  expect(containsText(renderer, '2 / 3 · REVIEW')).toBe(false);
});

test('picking a provider updates the amount summary in place', async () => {
  const renderer = await renderApp();
  await login(renderer);
  await pressButton(renderer, 'Add money');
  expect(hostNodes(renderer, 'deposit-preview')).toEqual([]);

  await pressButton(renderer, 'HaloPesa');
  const tile = pressableWithLabel(renderer, 'HaloPesa');
  expect(tile!.props.accessibilityState).toEqual({ selected: true });
  // The seeded amount (TZS 50,000) against the current balance (TZS 482,500), without another tap.
  expect(hostNodes(renderer, 'deposit-preview').length).toBe(1);
  expect(containsText(renderer, 'TZS 532,500')).toBe(true);
  expect(containsText(renderer, 'From HaloPesa')).toBe(true);

  // A quick amount rewrites both the field and the preview.
  await pressButton(renderer, 'TZS 25,000');
  expect(containsText(renderer, 'TZS 507,500')).toBe(true);
  // And the old label on the primary action is retired: it goes to review, it does not say so.
  expect(hasButton(renderer, 'Continue to review')).toBe(false);
});

test('the confirmation sentence and the fee claims are gone from the top-up screen', async () => {
  const renderer = await renderApp();
  await login(renderer);
  await pressButton(renderer, 'Add money');
  await pressButton(renderer, 'M-PESA');
  // Both before and after choosing a provider: the sentence was removed, not reworded.
  expect(containsText(renderer, 'confirms the top-up')).toBe(false);
  expect(containsText(renderer, 'Your balance updates')).toBe(false);
  expect(containsText(renderer, 'no top-up fee')).toBe(false);
  expect(containsText(renderer, 'No fee')).toBe(false);
});

test('the review step is a summary and a button, with nothing between them', async () => {
  const renderer = await renderApp();
  await login(renderer);
  await pressButton(renderer, 'Add money');
  await pressButton(renderer, 'M-PESA');
  await setField(renderer, 'M-PESA number', '0754 000 111');
  await pressButton(renderer, 'Continue');
  expect(containsText(renderer, '2 / 3 · REVIEW')).toBe(true);
  // The paragraph above the button is gone, and so is the approval verb on the button.
  expect(containsText(renderer, 'does not touch any protected payment')).toBe(false);
  expect(containsText(renderer, 'licensed partner')).toBe(false);
  expect(hasButton(renderer, 'Authorize top-up')).toBe(false);
  expect(hasButton(renderer, 'Continue')).toBe(true);
  // What the paragraph was there to reassure is still on screen as facts, not prose.
  expect(containsText(renderer, 'Amount to add')).toBe(true);
  expect(containsText(renderer, 'Coming from')).toBe(true);
  expect(containsText(renderer, 'Wallet after this')).toBe(true);
  await pressButton(renderer, 'Continue');
  expect(showsText(renderer, 'Code Verification')).toBe(true);
  expect(containsText(renderer, '3 / 3 · CODE VERIFICATION')).toBe(true);
});

test('the review step shows the operator mark instead of typing its name', async () => {
  const renderer = await renderApp();
  await login(renderer);
  await pressButton(renderer, 'Add money');
  await pressButton(renderer, 'Mix by YAS');
  await setField(renderer, 'Mix by YAS number', '0713 000 222');
  await setField(renderer, 'Amount in Tanzanian shillings', '25000');
  await pressButton(renderer, 'Continue');
  expect(containsText(renderer, 'Review top-up')).toBe(true);
  // One mark, and it is the one that was tapped: the a11y label carries the name, the row does not.
  expect(hostNodes(renderer, 'summary-logo').length).toBe(1);
  const mark = hostNodes(renderer, 'summary-logo')[0];
  // The Image's label is not rendered text, so it is read off the node rather than the screen.
  expect(mark.props.accessibilityLabel).toBe('Mix by YAS logo');
  expect(mark.props.source).toBeDefined();
  expect(containsText(renderer, 'Mix by YAS ·')).toBe(false);
  expect(containsText(renderer, '+255 713 000 222')).toBe(true);
  // The amount is not the number the user typed, and the fee row is untouched by this change.
  expect(containsText(renderer, 'TZS 25,000')).toBe(true);
});

test('the payment receipt reads as a slip and can be shared', async () => {
  const renderer = await renderApp();
  await toTransferReceipt(renderer);

  expect(hostNodes(renderer, 'receipt-card').length).toBe(1);
  expect(hostNodes(renderer, 'receipt-tear').length).toBe(1);
  // Rows are labelled by what actually happened, instead of one generic "Description".
  expect(containsText(renderer, 'Sent to')).toBe(true);
  expect(containsText(renderer, 'Destination')).toBe(true);
  expect(containsText(renderer, 'Asha Mushi')).toBe(true);
  expect(containsText(renderer, 'Description')).toBe(false);
  // A receipt records a reference and a real instant, not the activity list's "Just now".
  expect(hostNodes(renderer, 'receipt-reference').length).toBe(1);
  expect(containsText(renderer, ' at ')).toBe(true);
  expect(containsText(renderer, 'Just now')).toBe(false);
  // The seal is an icon now, not a raw tick character rendered in whatever the device font is.
  expect(showsText(renderer, '\u2713')).toBe(false);

  // Sharing attaches the PDF document, so the plain-text sheet is not used at all.
  const shareSpy = jest
    .spyOn(Share, 'share')
    .mockImplementation(
      (() => Promise.resolve({ action: 'sharedAction' })) as unknown as typeof Share.share,
    );
  await pressAndSettle(renderer, 'Share receipt');
  expect(shareSpy).not.toHaveBeenCalled();
  shareSpy.mockRestore();

  const write = BlobUtil.fs.writeFile as unknown as jest.Mock;
  const chooser = BlobUtil.open.chooser as unknown as jest.Mock;
  expect(write).toHaveBeenCalledTimes(1);
  // A transient payload for the sheet goes to the cache directory, not to documents.
  expect(String(write.mock.calls[0][0])).toMatch(/\/cache\/receipt-TX-\d+\.pdf$/);
  expect(String.fromCharCode(...(write.mock.calls[0][1] as number[])).startsWith('%PDF-1.4')).toBe(true);
  expect(chooser).toHaveBeenCalledTimes(1);
  expect(chooser.mock.calls[0][0]).toBe(write.mock.calls[0][0]);
  expect(chooser.mock.calls[0][1]).toEqual({ mime: 'application/pdf', title: 'Share receipt' });
});

test('a receipt with no file system still goes out as text', async () => {
  const renderer = await renderApp();
  await toTransferReceipt(renderer);
  // No writable file means no document to attach, which is the one job left for the text payload:
  // the user must still be able to send the receipt.
  (BlobUtil.fs.writeFile as unknown as jest.Mock).mockImplementationOnce(() =>
    Promise.reject(new Error('ENOENT')),
  );
  const shareSpy = jest
    .spyOn(Share, 'share')
    .mockImplementation(
      (() => Promise.resolve({ action: 'sharedAction' })) as unknown as typeof Share.share,
    );

  await pressAndSettle(renderer, 'Share receipt');

  expect(shareSpy).toHaveBeenCalledTimes(1);
  const payload = shareSpy.mock.calls[0][0] as unknown as { title: string; message: string };
  expect(payload.message).toContain('TZS 75,000');
  expect(payload.message).toContain('Sent to: Asha Mushi');
  expect(containsText(renderer, 'shared as text')).toBe(true);
  // Falling back must not also claim a document exists.
  expect(BlobUtil.open.chooser).not.toHaveBeenCalled();
  shareSpy.mockRestore();
});

test('backing out of the share sheet does not send the text receipt instead', async () => {
  const renderer = await renderApp();
  await toTransferReceipt(renderer);
  // The chooser rejects when the user cancels. Treating that as "no file" would fire a second,
  // unasked-for share of a different format.
  (BlobUtil.open.chooser as unknown as jest.Mock).mockImplementationOnce(() =>
    Promise.reject(new Error('user cancelled')),
  );
  const shareSpy = jest
    .spyOn(Share, 'share')
    .mockImplementation(
      (() => Promise.resolve({ action: 'sharedAction' })) as unknown as typeof Share.share,
    );

  await pressAndSettle(renderer, 'Share receipt');

  expect(BlobUtil.fs.writeFile).toHaveBeenCalledTimes(1);
  expect(shareSpy).not.toHaveBeenCalled();
  expect(containsText(renderer, 'ready whenever you want to share it')).toBe(true);
  expect(containsText(renderer, 'shared as text')).toBe(false);
  shareSpy.mockRestore();
});

// The auto-applied mock is a module singleton, so its call history has to be reset per test or the
// counts below measure the whole file instead of the one interaction under test.
beforeEach(() => {
  (BlobUtil.fs.writeFile as unknown as jest.Mock).mockClear();
  (BlobUtil.open.file as unknown as jest.Mock).mockClear();
  (BlobUtil.open.chooser as unknown as jest.Mock).mockClear();
});

/**
 * `react-native-blob-util` has no native side under Jest, so the root __mocks__ entry stands in.
 * These cover the app's half of the contract: what bytes it asks to write, where they go, and what it
 * tells the user afterwards.
 */
test('the receipt downloads a PDF and reports where it went', async () => {
  const renderer = await renderApp();
  await toTransferReceipt(renderer);

  expect(hostNodes(renderer, 'receipt-download').length).toBe(1);
  const write = BlobUtil.fs.writeFile as unknown as jest.Mock;
  const open = BlobUtil.open.file as unknown as jest.Mock;
  expect(write).not.toHaveBeenCalled();

  await pressAndSettle(renderer, 'Download receipt as PDF');

  expect(write).toHaveBeenCalledTimes(1);
  const [target, bytes, encoding] = write.mock.calls[0];
  expect(String(target)).toMatch(/\/receipt-TX-\d+\.pdf$/);
  expect(encoding).toBe('ascii');
  // Real PDF bytes, not a text file with a .pdf name on it.
  expect(Array.isArray(bytes)).toBe(true);
  expect(String.fromCharCode(...(bytes as number[]).slice(0, 8))).toBe('%PDF-1.4');
  expect((bytes as number[]).every(byte => byte >= 0 && byte <= 255)).toBe(true);
  // The document is handed to a viewer once it is on disk.
  expect(open).toHaveBeenCalledTimes(1);
  expect(open.mock.calls[0][0]).toBe(target);
  expect(containsText(renderer, 'saved to your files')).toBe(true);
});

test('the download still counts when nothing on the device opens PDFs', async () => {
  const renderer = await renderApp();
  await toTransferReceipt(renderer);
  // The platform rejects the open both when there is no viewer and when the user backs out of the
  // sheet. Neither one un-writes the file, so the message must not claim a failure.
  (BlobUtil.open.file as unknown as jest.Mock).mockImplementationOnce(() =>
    Promise.reject(new Error('ENOAPP')),
  );

  await pressAndSettle(renderer, 'Download receipt as PDF');

  expect(BlobUtil.fs.writeFile).toHaveBeenCalledTimes(1);
  expect(containsText(renderer, 'saved to your files')).toBe(true);
  expect(containsText(renderer, 'could not be saved')).toBe(false);
});

test('a write that fails says so instead of claiming a file exists', async () => {
  const renderer = await renderApp();
  await toTransferReceipt(renderer);
  (BlobUtil.fs.writeFile as unknown as jest.Mock).mockImplementationOnce(() =>
    Promise.reject(new Error('EACCES')),
  );

  await pressAndSettle(renderer, 'Download receipt as PDF');

  expect(containsText(renderer, 'could not be saved')).toBe(true);
  expect(containsText(renderer, 'saved to your files')).toBe(false);
  // Share is unaffected: the receipt can still leave the app as text.
  expect(hostNodes(renderer, 'receipt-share').length).toBe(1);
});

test('the receipt cannot leave the app holding what the payload rules forbid', async () => {
  const renderer = await renderApp();
  await login(renderer);
  await pressButton(renderer, 'Send');
  // A recipient typed as an MSISDN is what PD-03 is about: the field asks for a name, and users put
  // numbers in fields. The bank channel is used here because it is the case PD-02 is written against -
  // a named institution on the screen that must not appear in the payload.
  await fillBankRecipient(renderer, '0754000111', 'NMB Bank', '0123 4567 890');
  await pressButton(renderer, 'Review transfer');
  await pressButton(renderer, 'Continue to confirmation');
  await typeOtp(renderer, 'Transfer code digit');
  await pressAndSettle(renderer, 'Send TZS 75,000');

  // The document is what normally leaves the app, so the fallback is forced in order to read the
  // text form and hold it against the same rules.
  (BlobUtil.fs.writeFile as unknown as jest.Mock).mockImplementationOnce(() =>
    Promise.reject(new Error('ENOENT')),
  );
  const shareSpy = jest
    .spyOn(Share, 'share')
    .mockImplementation(
      (() => Promise.resolve({ action: 'sharedAction' })) as unknown as typeof Share.share,
    );
  await pressAndSettle(renderer, 'Share receipt');
  const message = (shareSpy.mock.calls[0][0] as unknown as { message: string }).message;
  shareSpy.mockRestore();

  // PD-02: the destination bank is on the screen and not in the payload.
  expect(containsText(renderer, 'NMB Bank')).toBe(true);
  expect(message).not.toMatch(/\b(NMB|CRDB|NBC|TPB|AIRTEL|TIGO|VODACOM|HALOPESA)\b/i);
  expect(message).toContain('a partner institution');
  // PD-03: no run of nine or more digits survives into text that travels over chat.
  expect(message).not.toMatch(/\+?\d{9,}/);
  // NOTIF-04: the approved not-proof-of-payment line rides along.
  expect(message).toContain(DISCLAIMERS.en);
  // The whole gate, asserted with the app's own validator rather than a second copy of its rules.
  expect(() => assertSharePayloadSafe({ text: message, uri: '', language: 'en' })).not.toThrow();
});

test('the downloaded PDF carries the redacted record too', async () => {
  const renderer = await renderApp();
  await toTransferReceipt(renderer);
  await pressAndSettle(renderer, 'Download receipt as PDF');

  const write = BlobUtil.fs.writeFile as unknown as jest.Mock;
  const pdf = String.fromCharCode(...(write.mock.calls[0][1] as number[]));
  expect(pdf.startsWith('%PDF-1.4')).toBe(true);
  expect(pdf).not.toMatch(/NMB|CRDB|NBC|TPB|AIRTEL|TIGO|VODACOM|HALOPESA/i);
  expect(pdf).toContain('a partner institution');
  expect(pdf).toContain(DISCLAIMERS.en);
});

test('a top-up receipt names the wallet the money came from', async () => {
  const renderer = await renderApp();
  await login(renderer);
  await pressButton(renderer, 'Add money');
  await pressButton(renderer, 'M-PESA');
  await setField(renderer, 'M-PESA number', '0754 000 111');
  await pressButton(renderer, 'Continue');
  await pressButton(renderer, 'Continue');
  for (let index = 1; index <= 6; index += 1) {
    await setField(renderer, `Top-up code digit ${index}`, '4');
  }
  await pressAndSettle(renderer, 'Add TZS 50,000');
  expect(showsText(renderer, 'Sandbox top-up recorded')).toBe(true);
  expect(containsText(renderer, 'Top-up from')).toBe(true);
  expect(containsText(renderer, 'Added to')).toBe(true);
  expect(containsText(renderer, 'M-PESA')).toBe(true);
  // Nothing the ledger does not carry: Transaction has no fee field, so no fee line is invented.
  expect(containsText(renderer, 'Fee')).toBe(false);
});

test('the last top-up step verifies an OTP instead of asking for the app PIN', async () => {
  const renderer = await renderApp();
  await login(renderer);
  await pressButton(renderer, 'Add money');
  await pressButton(renderer, 'M-PESA');
  await setField(renderer, 'M-PESA number', '0754 000 111');
  await pressButton(renderer, 'Continue');
  await pressButton(renderer, 'Continue');
  // Six single-character boxes, the same shape account verification uses.
  for (let index = 1; index <= 6; index += 1) {
    expect(hasInput(renderer, `Top-up code digit ${index}`)).toBe(true);
  }
  // The app PIN is not what authorises a top-up, and the "nothing is added until..." line is gone.
  expect(hasInput(renderer, 'AirLipa PIN')).toBe(false);
  expect(containsText(renderer, 'Nothing is added until')).toBe(false);
  expect(containsText(renderer, 'Enter your PIN')).toBe(false);
  expect(hasButton(renderer, 'Authorize top-up')).toBe(false);
  // Nothing on this screen claims to be an authorisation any more - not the title, not the copy.
  expect(containsText(renderer, 'Authorize')).toBe(false);
  // The "in this prototype no provider is charged" footnote is off the screen too.
  expect(containsText(renderer, 'In this prototype')).toBe(false);
  expect(containsText(renderer, 'demo state')).toBe(false);
  expect(
    containsText(renderer, 'verify the code') || containsText(renderer, 'Enter any 6 digits'),
  ).toBe(true);
  // The code is addressed to the number that was entered, formatted - and to nothing else: the
  // operator is not named on this step, because the SMS is the only thing the user must act on.
  expect(containsText(renderer, 'no SMS is sent')).toBe(true);
  expect(containsText(renderer, 'M-PESA')).toBe(false);
  // Non-digits and over-long input are refused per box.
  await setField(renderer, 'Top-up code digit 1', '12a3');
  expect(inputValue(renderer, 'Top-up code digit 1')).toBe('3');
  // Resend clears the boxes and says where the new code went.
  await pressButton(renderer, 'Resend code');
  expect(containsText(renderer, 'Sandbox mode does not send verification codes')).toBe(true);
  expect(inputValue(renderer, 'Top-up code digit 1')).toBe('');
});

test('the provider tiles carry the operator marks, one distinct asset each', async () => {
  const renderer = await renderApp();
  await login(renderer);
  await pressButton(renderer, 'Add money');
  // Four tiles on this screen, four marks - and not one image reused four times. The assertion is on
  // node count rather than on the shape of `source`, because Metro hands Image a numeric asset id and
  // Jest's asset transformer hands it a path.
  const marks = renderer.root.findAllByType(Image);
  expect(marks.length).toBe(4);
  // Sources cannot be compared here: the Jest asset transformer hands every require the same stub.
  // The distinctness check below goes to the files themselves instead.
  for (const mark of marks) {
    expect(mark.props.source).toBeDefined();
  }
  // Every referenced plate must be a real file in the repo, or the bundle build fails on a device.
  const source = fs.readFileSync(require.resolve('../App.tsx'), 'utf8');
  const assets = [...source.matchAll(/require\('\.\/(assets\/providers\/[a-z0-9-]+\.png)'\)/g)].map(
    match => match[1],
  );
  expect(assets.sort()).toEqual([
    'assets/providers/airtel-money.png',
    'assets/providers/halopesa.png',
    'assets/providers/mixx-by-yas.png',
    'assets/providers/mpesa.png',
  ]);
  const digests = new Set<string>();
  for (const asset of assets) {
    const file = path.join(__dirname, '..', asset);
    expect(fs.existsSync(file)).toBe(true);
    // Bytes, not names: four files called different things could still be the same picture.
    digests.add(require('crypto').createHash('md5').update(fs.readFileSync(file)).digest('hex'));
  }
  expect(digests.size).toBe(4);
  // The monogram letters this picker used before are gone; the printed names are what remain.
  for (const letter of ['A', 'M', 'Y', 'H']) {
    expect(showsText(renderer, letter)).toBe(false);
  }
  for (const name of ['Airtel Money', 'M-PESA', 'Mix by YAS', 'HaloPesa']) {
    expect(showsText(renderer, name)).toBe(true);
  }
});

test('the number asked for belongs to the provider that was picked', async () => {
  const renderer = await renderApp();
  await login(renderer);
  await pressButton(renderer, 'Add money');
  // No number box until a provider exists - an unselected wallet has no number to ask for.
  expect(hasInput(renderer, 'M-PESA number')).toBe(false);
  expect(hasInput(renderer, 'HaloPesa number')).toBe(false);

  await pressButton(renderer, 'M-PESA');
  expect(hasInput(renderer, 'M-PESA number')).toBe(true);
  await pressButton(renderer, 'Continue');
  expect(containsText(renderer, 'Enter the M-PESA number to top up')).toBe(true);
  expect(containsText(renderer, '2 / 3 · REVIEW')).toBe(false);

  // Rejected before the amount is even looked at, and with the same validator sign-up uses.
  await setField(renderer, 'M-PESA number', '0123456');
  await pressButton(renderer, 'Continue');
  expect(containsText(renderer, 'That is not a Tanzanian mobile number')).toBe(true);
  expect(containsText(renderer, '2 / 3 · REVIEW')).toBe(false);
  expect(containsText(renderer, 'Enter an amount of TZS 1,000 or more')).toBe(false);

  // Each provider keeps its own number: these are four networks, not one inbox.
  await setField(renderer, 'M-PESA number', '0754 000 111');
  await pressButton(renderer, 'HaloPesa');
  expect(hasInput(renderer, 'HaloPesa number')).toBe(true);
  expect(inputValue(renderer, 'HaloPesa number')).toBe('');
  await setField(renderer, 'HaloPesa number', '0669 222 333');
  // ...and both survive the round trip. The last assertion cannot read HaloPesa's box while
  // M-PESA's is on screen, so it goes back for it.
  await pressButton(renderer, 'M-PESA');
  expect(inputValue(renderer, 'M-PESA number')).toBe('0754 000 111');
  await pressButton(renderer, 'HaloPesa');
  expect(inputValue(renderer, 'HaloPesa number')).toBe('0669 222 333');
});

test('the provider row is separated from the amount card, before and after a pick', async () => {
  const renderer = await renderApp();
  await login(renderer);
  await pressButton(renderer, 'Add money');
  // Nothing picked yet: a spacer keeps the tiles off the amount card.
  const gap = hostNodes(renderer, 'deposit-source-gap');
  expect(gap.length).toBe(1);
  expect(styleValue(gap[0], 'height') as number).toBeGreaterThanOrEqual(16);

  // Picked: the number field belongs to the provider block (tight above) and the separation to the
  // card belongs below it - the field must not end up hugging the card instead of the tiles.
  await pressButton(renderer, 'M-PESA');
  expect(hostNodes(renderer, 'deposit-source-gap')).toEqual([]);
  const field = hostNodes(renderer, 'deposit-number-field')[0];
  expect(field).toBeDefined();
  expect(styleValue(field, 'marginTop') as number).toBeGreaterThanOrEqual(12);
  expect(styleValue(field, 'marginBottom') as number).toBeGreaterThanOrEqual(8);
});

test('the amount field strips non-digits and shows the grouped value', async () => {
  const renderer = await renderApp();
  await login(renderer);
  await pressButton(renderer, 'Add money');
  const input = amountInputField(renderer);
  await ReactTestRenderer.act(() => {
    input.props.onChangeText('1a2,3B4000');
  });
  // Grouping is display only - the state the validators read stays digits-only.
  expect(input.props.value).toBe('1,234,000');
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
  await pressAndSettle(renderer, 'Pay bill');
  expect(showsText(renderer, 'Sandbox bill payment recorded')).toBe(true);
});

// ---------------------------------------------------------------------------
// Busy states — the app answers a tap before the screen changes.
// ---------------------------------------------------------------------------

/** True while the button with this label is drawing its spinner and refusing a second tap. */
function isWorking(renderer: ReactTestRenderer.ReactTestRenderer, label: string): boolean {
  const button = pressableWithLabel(renderer, label);
  return button !== undefined && button.props.accessibilityState?.busy === true;
}

function spinners(renderer: ReactTestRenderer.ReactTestRenderer): number {
  return renderer.root.findAllByType(ActivityIndicator).length;
}

test('an action shows it is working before the screen changes, and a second tap is ignored', async () => {
  const renderer = await renderApp();
  await login(renderer);
  await pressButton(renderer, 'See escrow payments');
  await pressButton(renderer, 'Start an escrow payment');
  await setField(renderer, 'Amount in Tanzanian shillings', '120000');

  const create = pressableWithLabel(renderer, 'Create contract')!;
  await ReactTestRenderer.act(() => {
    create.props.onPress();
  });

  // Working: the button is the progress indicator, and it says so to a screen reader too.
  expect(isWorking(renderer, 'Create contract')).toBe(true);
  expect(spinners(renderer)).toBeGreaterThan(0);
  // The second tap lands while the first is still in flight and is ignored.
  await ReactTestRenderer.act(() => {
    pressableWithLabel(renderer, 'Create contract')!.props.onPress();
  });
  await settleWorkingAction();

  // The work landed once: one contract, and the spinner is gone.
  expect(isWorking(renderer, 'Create contract')).toBe(false);
  expect(containsText(renderer, 'Send it to Amina Juma')).toBe(true);
  await pressButton(renderer, 'Go back');
  await pressButton(renderer, 'All contracts');
  // React renders each pressable through more than one layer, so count distinct labels.
  const contracts = new Set(
    renderer.root
      .findAll(
        node =>
          typeof node.props.accessibilityLabel === 'string' &&
          node.props.accessibilityLabel.startsWith('Open PP-'),
      )
      .map(node => node.props.accessibilityLabel as string),
  );
  expect([...contracts]).toHaveLength(1);
});

test('sharing a receipt says it is preparing until the file and the sheet are done', async () => {
  const renderer = await renderApp();
  await toTransferReceipt(renderer);

  // Hold the write open the way a slow disk would.
  let release: () => void = () => undefined;
  const gate = new Promise<void>(resolve => {
    release = resolve;
  });
  (BlobUtil.fs.writeFile as unknown as jest.Mock).mockImplementationOnce(() => gate);

  await ReactTestRenderer.act(() => {
    pressableWithLabel(renderer, 'Share receipt')!.props.onPress();
  });
  expect(isWorking(renderer, 'Share receipt')).toBe(true);
  expect(containsText(renderer, 'Preparing…')).toBe(true);

  await ReactTestRenderer.act(async () => {
    release();
    for (let tick = 0; tick < 8; tick += 1) {
      await Promise.resolve();
    }
  });
  expect(isWorking(renderer, 'Share receipt')).toBe(false);
  expect(containsText(renderer, 'Preparing…')).toBe(false);
  // The document still went to the sheet exactly once.
  expect(BlobUtil.open.chooser).toHaveBeenCalledTimes(1);
});

test('opening the link in WhatsApp shows the button working and ignores a second tap', async () => {
  const openURL = jest
    .spyOn(Linking, 'openURL')
    .mockResolvedValue(undefined) as jest.MockedFunction<typeof Linking.openURL>;
  const renderer = await renderApp();
  await openFundedDetail(renderer);
  await pressButton(renderer, 'Send the contract link');
  await pressButton(renderer, 'Share by WhatsApp');
  await pressButton(renderer, 'Create link');

  await ReactTestRenderer.act(() => {
    pressableWithLabel(renderer, 'Open WhatsApp')!.props.onPress();
  });
  expect(isWorking(renderer, 'Open WhatsApp')).toBe(true);
  // A second tap while the app is being opened is ignored.
  await ReactTestRenderer.act(() => {
    pressableWithLabel(renderer, 'Open WhatsApp')!.props.onPress();
  });
  await settleWorkingAction();

  expect(isWorking(renderer, 'Open WhatsApp')).toBe(false);
  expect(openURL).toHaveBeenCalledTimes(1);
  openURL.mockRestore();
});

test('a payment waiting on the API keeps its button working until the answer arrives', async () => {
  const renderer = await renderApp();
  await login(renderer);
  await pressButton(renderer, 'All services');
  await pressButton(renderer, 'Bill payments');
  await pressButton(renderer, 'TANESCO - Electricity (LUKU)');
  await pressButton(renderer, 'Fetch bill');
  await pressButton(renderer, 'Continue to confirmation');

  // Hold the payment request open, the way a slow network would.
  let release: () => void = () => undefined;
  const gate = new Promise<void>(resolve => {
    release = resolve;
  });
  const passthrough = apiFetch.getMockImplementation()!;
  apiFetch.mockImplementation(async (input: unknown, init: unknown) => {
    await gate;
    return passthrough(input, init);
  });

  await ReactTestRenderer.act(() => {
    pressableWithLabel(renderer, 'Pay bill')!.props.onPress();
  });
  await settleWorkingAction();
  expect(isWorking(renderer, 'Pay bill')).toBe(true);
  expect(spinners(renderer)).toBeGreaterThan(0);
  // Nothing claims the payment happened while the request is still open.
  expect(containsText(renderer, 'Sandbox bill payment recorded')).toBe(false);

  await ReactTestRenderer.act(async () => {
    release();
    await Promise.resolve();
  });
  await settleWorkingAction();
  expect(isWorking(renderer, 'Pay bill')).toBe(false);
  expect(containsText(renderer, 'Sandbox bill payment recorded')).toBe(true);
  apiFetch.mockImplementation(passthrough);
});

// ---------------------------------------------------------------------------
// Protected Payment (escrow) integration — drives the real engine through the UI.
// ---------------------------------------------------------------------------

/**
 * The counterparty's side of an agreement lives on the link they are sent, so the tests drive the
 * seller the way the product does: open the share sheet, create the link, then act from the preview
 * the recipient would see. Nothing here presses a button on somebody else's behalf.
 */
async function actFromSharedLink(
  renderer: ReactTestRenderer.ReactTestRenderer,
  openShareLabel: string,
  actions: Array<string | { field: string; value: string }>,
) {
  await pressButton(renderer, openShareLabel);
  await pressButton(renderer, 'Create link');
  await pressButton(renderer, 'Preview what they see');
  for (const action of actions) {
    if (typeof action === 'string') {
      await pressButton(renderer, action);
    } else {
      await setField(renderer, action.field, action.value);
    }
  }
  // Back out of the recipient preview, then out of the share sheet.
  await pressButton(renderer, 'Go back');
  await pressButton(renderer, 'Go back');
}

/**
 * Drives the real engine from the UI to a funded contract and stops on its timeline.
 *
 * Three of the steps are the buyer's own: describe the deal (which is also their signature), send the
 * link, then pay. The seller's acceptance arrives through that link, so it is never a button on the
 * buyer's screen.
 */
async function openFundedDetail(
  renderer: ReactTestRenderer.ReactTestRenderer,
  amount = '120000',
) {
  await login(renderer);
  await pressButton(renderer, 'See escrow payments');
  await pressButton(renderer, 'Start an escrow payment');
  await setField(renderer, 'Amount in Tanzanian shillings', amount);
  await pressButton(renderer, 'Create contract');
  // Creating the contract already lands on the share sheet, so the seller's side starts there.
  await pressButton(renderer, 'Create link');
  await pressButton(renderer, 'Preview what they see');
  await pressButton(renderer, 'Accept this contract');
  await pressButton(renderer, 'Go back');
  await pressButton(renderer, 'Go back');
  await pressButton(renderer, `Pay TZS ${Number(amount).toLocaleString('en-US')}`);
}

/**
 * Signs in the way the app now demands: an identifier plus a password of at least eight
 * characters. The mobile route is the default, matching how the account was created.
 */
async function submitCredentials(renderer: ReactTestRenderer.ReactTestRenderer) {
  if (hasInput(renderer, 'Mobile number') && inputValue(renderer, 'Mobile number') === '') {
    await setField(renderer, 'Mobile number', '0754 000 111');
  }
  if (hasInput(renderer, 'Email address') && inputValue(renderer, 'Email address') === '') {
    await setField(renderer, 'Email address', 'neema@example.com');
  }
  await setField(renderer, 'Password', 'password123');
  await pressAndSettle(renderer, 'Log in');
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

test('walks a contract from creation to funded escrow in three of the buyer’s steps', async () => {
  const renderer = await renderApp();
  await login(renderer);

  await pressButton(renderer, 'See escrow payments');
  await pressButton(renderer, 'Start an escrow payment');

  await setField(renderer, 'Amount in Tanzanian shillings', '250000');
  await pressButton(renderer, 'Create contract');

  // Creating the contract is the buyer's signature, so the next screen is the way to send it — not a
  // second screen re-reading terms the buyer just wrote.
  expect(containsText(renderer, 'Send it to Amina Juma')).toBe(true);
  expect(hasButton(renderer, 'Accept these terms')).toBe(false);

  // The seller accepts from the link the buyer sends them, and sees the same timeline.
  await pressButton(renderer, 'Create link');
  await pressButton(renderer, 'Preview what they see');
  expect(containsText(renderer, 'you are the seller on this contract')).toBe(true);
  expect(containsText(renderer, 'Contract created')).toBe(true);
  expect(containsText(renderer, 'Money in escrow')).toBe(true);
  await pressButton(renderer, 'Accept this contract');
  expect(containsText(renderer, 'Waiting for your payment')).toBe(true);
  await pressButton(renderer, 'Go back');
  await pressButton(renderer, 'Go back');

  // Fees are disclosed before the money moves (§6.7).
  expect(containsText(renderer, 'Amina Juma receives')).toBe(true);
  expect(hasButton(renderer, 'Pay TZS 250,000')).toBe(true);
  await pressButton(renderer, 'Pay TZS 250,000');

  // One tap funds it and the timeline moves on.
  expect(showsText(renderer, 'MONEY IN ESCROW')).toBe(true);
  expect(containsText(renderer, 'TZS 250,000 held for you')).toBe(true);
  expect(containsText(renderer, 'Waiting for Amina Juma to dispatch')).toBe(true);
  // Nothing on this screen is a job for the seller or for our operations team.
  expect(hasButton(renderer, 'Record verified delivery evidence')).toBe(false);
  expect(hasButton(renderer, 'Settle and close the agreement')).toBe(false);
});

test('the seller dispatches and marks delivery from the link, and the buyer is told when it is their turn', async () => {
  const renderer = await renderApp();
  await openFundedDetail(renderer, '120000');

  // Funded: the buyer's own screen waits, and says who it is waiting for.
  expect(containsText(renderer, 'Waiting for Amina Juma to dispatch')).toBe(true);
  expect(selectedDockAction(renderer)).toBe('Escrow');

  // The seller marks dispatch and delivery from the same link.
  await pressButton(renderer, 'Send the contract link');
  await pressButton(renderer, 'Create link');
  await pressButton(renderer, 'Preview what they see');
  await pressButton(renderer, 'Mark as dispatched');
  expect(containsText(renderer, 'Courier tracking reference')).toBe(true);
  await setField(renderer, 'Courier tracking reference', '88213');
  await pressButton(renderer, 'Mark as delivered');
  await pressButton(renderer, 'Go back');
  await pressButton(renderer, 'Go back');

  // Delivery is verified, so the release is the buyer's decision again.
  expect(showsText(renderer, 'YOUR DECISION')).toBe(true);
  expect(containsText(renderer, 'Delivery recorded')).toBe(true);
  expect(hasButton(renderer, 'Release TZS 120,000 to Amina Juma')).toBe(true);
});

test('releasing the money settles the contract without ops buttons', async () => {
  const renderer = await renderApp();
  await openFundedDetail(renderer, '120000');
  await actFromSharedLink(renderer, 'Send the contract link', [
    'Mark as dispatched',
    { field: 'Courier tracking reference', value: '88213' },
    'Mark as delivered',
  ]);

  await pressButton(renderer, 'Release TZS 120,000 to Amina Juma');

  // The payout is the other side of the flow, so it completes on its own: no "certify", no "settle".
  expect(showsText(renderer, 'COMPLETED')).toBe(true);
  expect(containsText(renderer, 'Money released to the seller')).toBe(true);
  expect(containsText(renderer, 'TZS 112,800 sent to Amina Juma')).toBe(true);
  expect(containsText(renderer, 'Complete')).toBe(true);
  expect(hasButton(renderer, 'Settle and close the agreement')).toBe(false);
  expect(hasButton(renderer, 'Send payout instructions to the provider')).toBe(false);
});

test('the seller declining refunds the buyer and closes the agreement', async () => {
  const renderer = await renderApp();
  await openFundedDetail(renderer, '120000');
  await actFromSharedLink(renderer, 'Send the contract link', [
    'I cannot fulfil this — refund the buyer',
  ]);

  // The refund is a committed outcome like any release, so it is paid out and closed without asking
  // anyone to press "provider confirms" or "settle".
  expect(showsText(renderer, 'COMPLETED')).toBe(true);
  expect(containsText(renderer, 'Money back to you')).toBe(true);
  expect(containsText(renderer, 'TZS 120,000 refunded to you')).toBe(true);
  expect(hasButton(renderer, 'Return the late payment on the original route')).toBe(false);
});

test('a dispute freezes the money and shows the case instead of a ledger', async () => {
  const renderer = await renderApp();
  await login(renderer);
  await pressButton(renderer, 'See escrow payments');
  await pressButton(renderer, 'Start an escrow payment');
  await setField(renderer, 'Amount in Tanzanian shillings', '120000');
  await pressButton(renderer, 'Create contract');
  await pressButton(renderer, 'Create link');
  await pressButton(renderer, 'Preview what they see');
  await pressButton(renderer, 'Accept this contract');
  await pressButton(renderer, 'Go back');
  await pressButton(renderer, 'Go back');
  await pressButton(renderer, 'Pay TZS 120,000');
  await actFromSharedLink(renderer, 'Send the contract link', [
    'Mark as dispatched',
    { field: 'Courier tracking reference', value: '88213' },
    'Mark as delivered',
  ]);
  expect(showsText(renderer, 'YOUR DECISION')).toBe(true);

  await pressButton(renderer, 'Something is wrong — raise a dispute');
  await pressButton(renderer, 'Freeze the money and open a dispute');

  // The freeze is a real engine state and the case is what the buyer sees.
  expect(showsText(renderer, 'DISPUTE OPEN')).toBe(true);
  expect(containsText(renderer, 'DSP-')).toBe(true);
  expect(containsText(renderer, ' frozen')).toBe(true);
  expect(containsText(renderer, '120,000')).toBe(true);
  // Analysis is not a customer button, and the ledger is not a customer screen.
  expect(hasButton(renderer, 'Assign an independent analyst')).toBe(false);
  expect(hasButton(renderer, 'Open ledger and audit trail')).toBe(false);
  expect(containsText(renderer, 'Double-entry journals')).toBe(false);
});

test('the escrow screens carry no demo labels and no operator controls', async () => {
  const renderer = await renderApp();
  await openFundedDetail(renderer, '120000');

  // Nothing on the buyer's side is labelled as a demonstration or as somebody else's job.
  const demoWording = renderedTextsOutsideDock(renderer).filter(text =>
    /\(demo\)|simulate|seller view|assign an independent analyst|payout instructions|custody statement/i.test(
      text,
    ),
  );
  expect(demoWording).toEqual([]);
  // The ledger screen is gone from the product, not merely hidden behind a button.
  expect(hasButton(renderer, 'Open ledger and audit trail')).toBe(false);
  expect(containsText(renderer, 'Where every shilling came from')).toBe(false);
  // So is the legal footer that told the customer this was pre-approval.
  expect(containsText(renderer, 'pending final regulatory approval')).toBe(false);
});

test('surfaces a rejection instead of silently ignoring an illegal transition', async () => {
  const renderer = await renderApp();
  await login(renderer);
  await pressButton(renderer, 'See escrow payments');
  await pressButton(renderer, 'Start an escrow payment');
  await setField(renderer, 'Amount in Tanzanian shillings', '999');
  await pressButton(renderer, 'Create contract');
  // Below the demo floor: the form refuses and explains, without creating an agreement.
  expect(showsText(renderer, 'Enter a whole amount of TZS 1,000 or more.')).toBe(true);
});

test('"escrow" is allowed in app navigation but still refused in payloads that leave the app', async () => {
  const renderer = await renderApp();
  await login(renderer);

  // Product decision, 2026-12-25: FR-M06-09 no longer governs in-app navigation, so the dashboard
  // action and the screen it opens both say Escrow.
  expect(hasButton(renderer, 'Escrow')).toBe(true);
  await pressButton(renderer, 'Escrow');
  expect(showsText(renderer, 'Escrow')).toBe(true);

  // The ban still applies to anything that leaves the device: the sharing module throws on a
  // payload containing the word, and that is not a UI convention but the last line of Gate G0.
  expect(() =>
    assertSharePayloadSafe({
      text: `Your escrow payment is ready to review. ${DISCLAIMERS.en}`,
      uri: 'https://airlipa.app/s/abcdef',
    }),
  ).toThrow(/FR-M06-09/);
  // The approved wording passes the same gate, disclaimer line included (NOTIF-04 requires it).
  assertSharePayloadSafe({
    text: `Your protected payment is ready to review. ${DISCLAIMERS.en}`,
    uri: 'https://airlipa.app/s/abcdef',
  });
});

// ---------------------------------------------------------------------------
// Contract sharing — QR, WhatsApp, SMS
// ---------------------------------------------------------------------------

test('the share screen renders a real QR image for the agreement link', async () => {
  const renderer = await renderApp();
  await openFundedDetail(renderer);
  await pressButton(renderer, 'Send the contract link');
  expect(containsText(renderer, 'Send it to Amina Juma')).toBe(true);

  await pressButton(renderer, 'Create link');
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
  await pressButton(renderer, 'Send the contract link');
  await pressButton(renderer, 'Share by WhatsApp');
  await pressButton(renderer, 'Create link');

  expect(containsText(renderer, 'Review the terms: https://airlipa.app/s/')).toBe(true);

  await pressButton(renderer, 'Open WhatsApp');
  expect(openURL).toHaveBeenCalledTimes(1);
  const launched = openURL.mock.calls[0][0];
  // No recipient field on the sheet: the contact is chosen inside WhatsApp itself.
  expect(launched.startsWith('whatsapp://send?text=')).toBe(true);
  // The payload carries no surname, no ids and no account reference.
  const payload = decodeURIComponent(launched);
  expect(payload).not.toContain('Juma');
  expect(payload).not.toContain('DST-');
  openURL.mockRestore();
});

test('the SMS channel drafts one message and never embeds a recipient number', async () => {
  const openURL = jest
    .spyOn(Linking, 'openURL')
    .mockResolvedValue(undefined) as jest.MockedFunction<typeof Linking.openURL>;
  const renderer = await renderApp();
  await openFundedDetail(renderer);
  await pressButton(renderer, 'Send the contract link');
  await pressButton(renderer, 'Share by SMS');
  await pressButton(renderer, 'Create link');

  await pressButton(renderer, 'Open SMS');
  const launched = openURL.mock.calls[0][0];
  expect(launched.startsWith('sms:?body=')).toBe(true);
  // Nothing about the recipient is on the record, so nothing of theirs can leak into the body.
  expect(decodeURIComponent(launched.split('body=')[1])).not.toContain('255713004551');
  openURL.mockRestore();
});

test('a revoked link stops resolving in the recipient preview', async () => {
  const renderer = await renderApp();
  await openFundedDetail(renderer);
  await pressButton(renderer, 'Send the contract link');
  await pressButton(renderer, 'Create link');
  await pressButton(renderer, 'Preview what they see');
  // A viewer sees the live state of the contract, timeline included - not a snapshot of the moment
  // the link was created.
  expect(containsText(renderer, 'Contract created')).toBe(true);
  expect(containsText(renderer, 'Money in escrow')).toBe(true);

  await pressButton(renderer, 'Go back');
  await pressButton(renderer, 'Revoke this link');
  expect(containsText(renderer, 'Link revoked')).toBe(true);
  await pressButton(renderer, 'Preview what they see');
  expect(containsText(renderer, 'withdrawn by the person who sent it')).toBe(true);
});

test('share rate limiting surfaces the rejection instead of failing silently', async () => {
  const renderer = await renderApp();
  await openFundedDetail(renderer);
  await pressButton(renderer, 'Send the contract link');
  await pressButton(renderer, 'Create link');
  for (let attempt = 0; attempt < 10; attempt += 1) {
    if (containsText(renderer, 'agreement shares per')) {
      break;
    }
    await pressButton(renderer, 'Create another link');
  }
  expect(containsText(renderer, 'agreement shares per')).toBe(true);
});

test('shared screens carry no commercial escrow wording', async () => {
  const renderer = await renderApp();
  await openFundedDetail(renderer);
  await pressButton(renderer, 'Send the contract link');
  await pressButton(renderer, 'Create link');
  // The dock's own "Escrow" chip is in-app navigation and is allowed to say it (2026-12-25). What
  // this test protects is the recipient-facing surface - the link, the QR caption, the WhatsApp and
  // SMS previews, the terms - so the dock is subtracted before the sweep rather than weakening the
  // rule for the whole screen.
  const wording = renderedTextsOutsideDock(renderer).filter(text => /escrow/i.test(text));
  expect(wording).toEqual([]);
});

// ---------------------------------------------------------------------------
// Mobile number at registration, and phone-or-email sign-in
// ---------------------------------------------------------------------------

test('registration collects a mobile number and normalises it to E.164', async () => {
  const renderer = await renderApp();
  await pressButton(renderer, 'Continue to AirLipa');
  await pressButton(renderer, 'Create an account');

  expect(showsText(renderer, 'Mobile number')).toBe(true);
  expect(containsText(renderer, 'Saved as +255 754 000 111')).toBe(false);

  await setField(renderer, 'Full name', 'Neema Joseph');
  await setField(renderer, 'Mobile number', '0713 004 551');
  expect(containsText(renderer, 'Saved as +255 713 004 551')).toBe(true);
  await setField(renderer, 'Email address', 'neema@example.com');

  await setField(renderer, 'Password', 'password123');
  await setField(renderer, 'Confirm password', 'password123');
  await pressAndSettle(renderer, 'Create account');
  expect(showsText(renderer, 'Sandbox verification')).toBe(true);
  expect(containsText(renderer, 'no SMS or email is sent')).toBe(true);
});

test('registration refuses a number that is not a Tanzanian mobile', async () => {
  const renderer = await renderApp();
  await pressButton(renderer, 'Continue to AirLipa');
  await pressButton(renderer, 'Create an account');
  await setField(renderer, 'Full name', 'Neema Joseph');
  await setField(renderer, 'Email address', 'neema@example.com');
  await setField(renderer, 'Mobile number', '0713');
  expect(containsText(renderer, 'Not a Tanzanian mobile number yet')).toBe(true);

  await setField(renderer, 'Password', 'password123');
  await setField(renderer, 'Confirm password', 'password123');
  await pressButton(renderer, 'Create account');

  expect(containsText(renderer, 'Enter a Tanzanian mobile number')).toBe(true);
  // Refused before the account is created.
  expect(containsText(renderer, 'Sandbox verification')).toBe(false);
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

test('the dashboard has no bottom bar, and Account sits top-right', async () => {
  const renderer = await renderApp();
  await login(renderer);
  expect(hostNodes(renderer, 'bottom-tabs')).toEqual([]);
  // The bar carried Home, Payment, Message and Account; the header and dock must still offer the
  // destinations a user actually needs from the dashboard.
  expect(hasButton(renderer, 'Account')).toBe(true);
  expect(hasButton(renderer, 'Notifications')).toBe(true);
  expect(hasButton(renderer, 'All services')).toBe(true);
  expect(hasButton(renderer, 'Home')).toBe(false);
  expect(hasButton(renderer, 'Payment')).toBe(false);
  expect(hasButton(renderer, 'Message')).toBe(false);
  // The action on this screen adds money, so it must not be labelled as taking money out.
  expect(hasButton(renderer, 'Withdraw')).toBe(false);
  expect(hasButton(renderer, 'Add money')).toBe(true);
});

test('every destination the tab bar used to own is still reachable, and every route back lands on Home', async () => {
  const renderer = await renderApp();
  await login(renderer);
  // Home, Payment, Message and Account were tabs. Home is the screen itself; the other three must
  // still be one tap away, and each must return to Home rather than dead-end somewhere else.
  const routes: Array<[string, string, string]> = [
    ['Send', 'RECIPIENT DETAILS', 'the payment flow'],
    ['Notifications', 'Notifications', 'messages'],
    ['Account', 'Log out', 'the profile'],
  ];
  for (const [label, marker, what] of routes) {
    await pressButton(renderer, label);
    expect(containsText(renderer, marker) || showsText(renderer, marker)).toBe(true);
    await pressButton(renderer, 'Go back');
    expect(hostNodes(renderer, 'quick-dock').length).toBe(1);
    expect(what).toBeTruthy();
  }
  // All services still carries the long tail, and returns home the same way.
  await pressButton(renderer, 'All services');
  expect(hasButton(renderer, 'Bill payments')).toBe(true);
  await pressButton(renderer, 'Go back');
  expect(hostNodes(renderer, 'quick-dock').length).toBe(1);
});

test('Account is in the header, not buried in a scroll', async () => {
  const renderer = await renderApp();
  await login(renderer);
  const account = renderer.root.findAll(
    node => node.props.accessibilityLabel === 'Account' && typeof node.props.onPress === 'function',
  );
  expect(account.length).toBe(1);
  // It lives in the Page header, which is outside the ScrollView, so it cannot scroll away.
  expect(renderedInsideScrollView(account[0])).toBe(false);
});

test('the dock and header reach send, notifications and account', async () => {
  const renderer = await renderApp();
  await login(renderer);
  await pressButton(renderer, 'Send');
  expect(containsText(renderer, 'RECIPIENT DETAILS')).toBe(true);
  // The dock travels with the user: a money-movement flow keeps it (2026-12-28), and the chip that
  // owns the flow is marked so the bar says which step of the app you are in.
  expect(hostNodes(renderer, 'quick-dock').length).toBe(1);
  expect(selectedDockAction(renderer)).toBe('Send');
  await pressButton(renderer, 'Go back');
  await pressButton(renderer, 'Notifications');
  expect(containsText(renderer, 'Notifications')).toBe(true);
  await pressButton(renderer, 'Go back');
  await pressButton(renderer, 'Account');
  expect(containsText(renderer, 'Log out')).toBe(true);
});

test('the bell lists what the API holds, and an unread row reads on tap', async () => {
  const renderer = await renderApp();
  await login(renderer);
  await pressButton(renderer, 'Notifications');

  expect(containsText(renderer, 'Money is protected')).toBe(true);
  expect(containsText(renderer, 'TZS 100,000 is held for')).toBe(true);
  expect(containsText(renderer, '1 unread')).toBe(true);
  // Two rows, one dot: the read row is not marked and not pressable.
  expect(hostNodes(renderer, 'notification-unread').length).toBe(1);
  expect(hasButton(renderer, 'New device signed in, unread')).toBe(false);

  await pressAndSettle(renderer, 'Money is protected, unread');

  expect(apiFetch).toHaveBeenCalledWith(
    expect.stringContaining('/notifications/12/read'),
    expect.objectContaining({ method: 'POST' }),
  );
  // Nothing is left unread, so the screen stops offering a row to press.
  expect(hostNodes(renderer, 'notification-unread').length).toBe(0);
  expect(hasButton(renderer, 'Money is protected, unread')).toBe(false);
});

test('marking everything read is the API call, not a local flag', async () => {
  const renderer = await renderApp();
  await login(renderer);
  await pressButton(renderer, 'Notifications');
  await pressAndSettle(renderer, 'Mark all read');

  expect(apiFetch).toHaveBeenCalledWith(
    expect.stringContaining('/notifications/read-all'),
    expect.objectContaining({ method: 'POST' }),
  );
  expect(hostNodes(renderer, 'notification-unread').length).toBe(0);
  // With nothing unread there is nothing to mark, so the control goes quiet rather than firing twice.
  const markAll = renderer.root
    .findAllByProps({ accessibilityLabel: 'Mark all read' })
    .find(node => typeof node.props.onPress === 'function');
  expect(markAll?.props.accessibilityState).toEqual({ busy: true, disabled: true });
});

test('a bell that cannot be loaded says so instead of showing invented rows', async () => {
  const renderer = await renderApp();
  await login(renderer);
  const original = apiFetch.getMockImplementation()!;
  apiFetch.mockImplementation(async (input: unknown, init?: RequestInit) => {
    if (String(input).endsWith('/notifications')) {
      return apiResponse({ message: 'Notifications are unavailable.', code: 'POLICY_NOT_SATISFIED' }, 422);
    }
    return original(input, init);
  });

  await pressButton(renderer, 'Notifications');
  expect(containsText(renderer, 'Notifications are unavailable.')).toBe(true);
  expect(containsText(renderer, 'Money is protected')).toBe(false);
});

test('protected payments keep the dominant slot on the dashboard', async () => {
  const renderer = await renderApp();
  await login(renderer);
  // The hero band is the one large card on the screen, above recent activity.
  expect(hasButton(renderer, 'See escrow payments')).toBe(true);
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
  // The legend is share of outflow, rounded, and only lists the categories that have any.
  expect(containsText(renderer, 'Sent 89%')).toBe(true);
  expect(containsText(renderer, 'Bills 11%')).toBe(true);
  expect(containsText(renderer, 'Withdrawn')).toBe(false);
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
  await toTransferReceipt(renderer);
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

test('the dashboard action opens the escrow screen', async () => {
  const renderer = await renderApp();
  await login(renderer);
  expect(hasButton(renderer, 'Escrow')).toBe(true);
  // The label is short now, so the four dock labels no longer wrap to different heights.
  await pressButton(renderer, 'Escrow');
  expect(showsText(renderer, 'Escrow')).toBe(true);
  expect(showsText(renderer, 'Start an escrow payment')).toBe(true);
});

const DOCK_ACTIONS = ['Add money', 'Escrow', 'Send', 'All services'];

/**
 * Each element appears twice in a test-renderer tree (the component and the host it renders), so
 * icon and dock lookups pin to the host node to count real marks rather than tree entries.
 */
function hostNodes(renderer: ReactTestRenderer.ReactTestRenderer, testID: string) {
  return renderer.root.findAll(node => node.props.testID === testID && typeof node.type === 'string');
}

function actionsIn(node: {findAll: (test: (n: any) => boolean) => any[]}) {
  return node
    .findAll(child => child.props.accessibilityRole === 'button' && typeof child.props.onPress === 'function')
    .map(child => child.props.accessibilityLabel);
}

/**
 * The dock chip the app is standing in, by label, or null when the screen belongs to no action.
 *
 * Read off `accessibilityState.selected` rather than off a colour, because that is also what a
 * screen reader announces - a highlight that only exists in the stylesheet would pass a visual
 * check and fail a blind user.
 */
function selectedDockAction(
  renderer: ReactTestRenderer.ReactTestRenderer,
): string | null {
  const dock = hostNodes(renderer, 'quick-dock')[0];
  if (!dock) {
    return null;
  }
  const selected = Array.from(
    new Set(
      dock
        .findAll(
          node =>
            typeof node.type === 'string' &&
            node.props.accessibilityState?.selected === true &&
            typeof node.props.accessibilityLabel === 'string',
        )
        .map(node => node.props.accessibilityLabel as string),
    ),
  );
  // At most one chip is current; two would mean the mapping in DOCK_SECTION overlaps.
  expect(selected.length).toBeLessThanOrEqual(1);
  return selected.length === 0 ? null : selected[0];
}

function renderedInsideScrollView(node: any): boolean {
  let current = node.parent;
  while (current) {
    if (current.type === ScrollView) {
      return true;
    }
    current = current.parent;
  }
  return false;
}

test('the four money actions live in a bottom dock, in order', async () => {
  const renderer = await renderApp();
  await login(renderer);
  const dock = hostNodes(renderer, 'quick-dock');
  expect(dock.length).toBe(1);
  expect(actionsIn(dock[0])).toEqual(DOCK_ACTIONS);
});

test('every dock label reserves two lines so the chips stay aligned', async () => {
  const renderer = await renderApp();
  await login(renderer);
  const dock = hostNodes(renderer, 'quick-dock')[0];
  const labels = dock.findAllByType(Text);
  expect(labels.length).toBe(4);
  // None of today's labels wraps, but the reserved box is what stops one long label from pushing
  // its chip out of line if a label is ever changed.
  labels.forEach(node => {
    expect(styleValue(node, 'height')).toBe(24);
    expect(styleValue(node, 'lineHeight')).toBe(12);
    expect(node.props.numberOfLines).toBe(2);
  });
});

test('the dock is pinned outside the scrolling page', async () => {
  const renderer = await renderApp();
  await login(renderer);
  const dock = hostNodes(renderer, 'quick-dock')[0];
  // Pinned: it is not part of any scroll view, so it stays on screen while the page moves.
  expect(renderedInsideScrollView(dock)).toBe(false);
  // findAll walks the tree in render order, so the dock being last proves it is pinned below the
  // page content rather than appended inside it.
  const pinned = renderer.root
    .findAll(node => ['quick-dock', 'bottom-tabs'].includes(node.props.testID as string))
    .filter(node => typeof node.type === 'string')
    .map(node => node.props.testID);
  expect(pinned).toEqual(['quick-dock']);
});

test('the shortcut row under the chart is gone, and no action is offered twice', async () => {
  const renderer = await renderApp();
  await login(renderer);
  // Removing the tile row must not leave a second copy of an action in the page.
  DOCK_ACTIONS.forEach(label => {
    const pressable = renderer.root.findAll(
      node => node.props.accessibilityLabel === label && typeof node.props.onPress === 'function',
    );
    expect(pressable.length).toBe(1);
    expect(renderedInsideScrollView(pressable[0])).toBe(false);
  });
  // The protected-payment band still follows the chart, so the page did not lose its anchor.
  expect(showsText(renderer, 'PROTECTED NOW')).toBe(true);
});

test('the dock stays on every screen the user navigates to', async () => {
  const renderer = await renderApp();
  await login(renderer);

  // The long tail off "All services": the dock is still there, so the way back to the money
  // actions never disappears behind a page the user opened from it.
  await pressButton(renderer, 'All services');
  expect(hasButton(renderer, 'Bill payments')).toBe(true);
  expect(hostNodes(renderer, 'quick-dock').length).toBe(1);
  expect(selectedDockAction(renderer)).toBe('All services');

  await pressButton(renderer, 'Bill payments');
  await pressButton(renderer, 'TANESCO - Electricity (LUKU)');
  expect(hostNodes(renderer, 'quick-dock').length).toBe(1);

  // A screen reached from the profile is no action's flow either, so the bar renders with nothing
  // selected rather than guessing at the nearest match.
  await pressButton(renderer, 'Go back');
  await pressButton(renderer, 'Go back');
  await pressButton(renderer, 'Account');
  expect(containsText(renderer, 'Log out')).toBe(true);
  expect(hostNodes(renderer, 'quick-dock').length).toBe(1);
  expect(selectedDockAction(renderer)).toBe(null);
});

test('each flow keeps the dock and marks the action that owns it', async () => {
  const renderer = await renderApp();
  await login(renderer);

  // Send: every step of the four-step transfer stays inside the "Send" chip.
  await pressButton(renderer, 'Send');
  expect(selectedDockAction(renderer)).toBe('Send');
  await pressButton(renderer, 'Go back');

  // Add money: the dock is on the first step and the one the user types an amount on.
  await pressButton(renderer, 'Add money');
  expect(selectedDockAction(renderer)).toBe('Add money');
  expect(hostNodes(renderer, 'quick-dock').length).toBe(1);
  await pressButton(renderer, 'Go back');

  // Escrow: the protected-payment screens are one flow in the bar's eyes.
  await pressButton(renderer, 'Escrow');
  expect(selectedDockAction(renderer)).toBe('Escrow');
  await pressButton(renderer, 'Start an escrow payment');
  expect(selectedDockAction(renderer)).toBe('Escrow');
  await pressButton(renderer, 'Go back');

  // Home is not inside an action, so nothing is filled in.
  await pressButton(renderer, 'Go back');
  expect(selectedDockAction(renderer)).toBe(null);
});

test('the dock never throws away what the user has typed', async () => {
  const renderer = await renderApp();
  await login(renderer);

  // Half a transfer: a named recipient on a named wallet.
  await pressButton(renderer, 'Send');
  await setField(renderer, 'Recipient full name', 'Asha Mushi');
  await pressButton(renderer, 'M-PESA');
  await setField(renderer, 'M-PESA number', '0754000111');
  await pressButton(renderer, 'Continue');
  expect(containsText(renderer, 'AMOUNT')).toBe(true);

  // Walking out of step 2 through the dock and back into step 1 returns the values, because the
  // flow's state lives above the screen. A user who taps the bar by accident must not have to
  // retype a phone number.
  await pressButton(renderer, 'Send');
  expect(containsText(renderer, 'RECIPIENT DETAILS')).toBe(true);
  const nameField = renderer.root
    .findAllByProps({ accessibilityLabel: 'Recipient full name' })
    .find(node => typeof node.props.onChangeText === 'function');
  expect(nameField!.props.value).toBe('Asha Mushi');
  expect(hostNodes(renderer, 'quick-dock').length).toBe(1);
});

test('the onboarding run carries no dock, and signing in brings it back', async () => {
  const renderer = await renderApp();
  const docked = () => hostNodes(renderer, 'quick-dock').length;

  // Splash, welcome, register, verify, identity, identity review, login: before sign-in there is no
  // wallet to add money to, so the bar has nothing to offer and the screen's own primary action is
  // the only thing to press.
  expect(docked()).toBe(0);
  await pressButton(renderer, 'Continue to AirLipa');
  expect(docked()).toBe(0);
  await pressButton(renderer, 'Create an account');
  expect(docked()).toBe(0);
  await setField(renderer, 'Full name', 'Neema Joseph');
  await setField(renderer, 'Mobile number', '0754 000 111');
  await setField(renderer, 'Email address', 'neema@example.com');
  await setField(renderer, 'Password', 'password123');
  await setField(renderer, 'Confirm password', 'password123');
  await pressAndSettle(renderer, 'Create account');
  expect(docked()).toBe(0);
  for (let index = 1; index <= 6; index += 1) {
    await setField(renderer, `Verification code digit ${index}`, '1');
  }
  await pressButton(renderer, 'Verify account');
  expect(docked()).toBe(0);
  await setField(renderer, 'National ID number', '19900101-12345-67890-12');
  await setField(renderer, 'Date of birth', '01 / 01 / 1990');
  await pressButton(renderer, 'Submit for verification');
  expect(docked()).toBe(0);
  await pressButton(renderer, 'Continue to login');
  expect(docked()).toBe(0);

  // Sign-in is the boundary: the first signed-in screen has the bar.
  await setField(renderer, 'Password', 'password123');
  await setField(renderer, 'Mobile number', '0754 000 111');
  await pressAndSettle(renderer, 'Log in');
  expect(docked()).toBe(1);
});

/**
 * The exception list is pinned against the Screen union parsed out of App.tsx.
 *
 * Docking is the default, so the only way a signed-in screen loses the bar is by being written into
 * DOCKLESS_SCREENS. This keeps that list honest in both directions: it may only contain real screen
 * names, and it may only contain the pre-auth run.
 */
test('every screen is docked unless it is one of the pre-auth exceptions', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'App.tsx'), 'utf8');
  const union = source.match(/type Screen =\n([\s\S]*?);\n/);
  expect(union).not.toBeNull();
  const declared = Array.from(union![1].matchAll(/\|\s*'([^']+)'/g)).map(match => match[1]);
  expect(declared.length).toBeGreaterThan(40);

  // The exceptions are the eight onboarding screens plus the splash. Nothing else may be listed,
  // because a dock-less signed-in screen is the bug this test exists to prevent.
  expect([...DOCKLESS_SCREENS].sort()).toEqual(
    [
      'code-sent',
      'identity',
      'identity-review',
      'login',
      'recover',
      'register',
      'splash',
      'verify',
      'welcome',
    ].sort(),
  );
  DOCKLESS_SCREENS.forEach(screen => {
    expect(declared).toContain(screen);
  });
});

test('dashboard marks are Lucide icons, not placeholder characters', async () => {
  const renderer = await renderApp();
  await login(renderer);
  // Lucide renders through react-native-svg; the root of each mark is the SVG view.
  const marks = renderer.root.findAll(node => node.type === 'RNSVGSvgView');
  expect(marks.length).toBeGreaterThan(8);
  marks.forEach(node => {
    // Lucide labels its own output, so a mark can be identified rather than merely counted.
    expect(node.props.className).toContain('lucide');
    expect(node.props.fill).toBe('none');
    expect(typeof node.props.stroke).toBe('string');
  });
  const placeholders = renderer.root
    .findAllByType(Text)
    .map(node => node.props.children)
    .filter(child => typeof child === 'string' && '\u2524\u25EB\u263A\u2302\u25CE\u25C7\u2667\u25A6\u229E\u25A3\u2699\u25F7\u2627?'.includes(child));
  expect(placeholders).toEqual([]);
});

test('every icon name the app uses resolves to a Lucide component', () => {
  const names = Object.keys(ICONS);
  expect(names.length).toBeGreaterThan(15);
  names.forEach(name => {
    expect(ICONS[name]).toBeTruthy();
  });
  const source = fs.readFileSync(require.resolve('../App.tsx'), 'utf8');
  const referenced = new Set<string>();
  for (const match of source.matchAll(/<Icon[^>]*name="([^"]+)"/g)) {
    referenced.add(match[1]);
  }
  for (const match of source.matchAll(/icon: '([a-zA-Z]+)'|'([a-zA-Z]+)': '[a-z]+' \u2014/g)) {
    referenced.add(match[1]);
  }
  // Names arriving through GLYPH_ICONS and the tab/row tables.
  for (const match of source.matchAll(/'(home|card|chat|user|bell|eye|eyeOff|deposit|withdraw|send|receipt|shield|grid|clock|lock|sliders|check|chevron|close|wallet|sparkle|help|terms)'/g)) {
    referenced.add(match[1]);
  }
  const unmapped = [...referenced].filter(name => !ICONS[name]);
  expect(unmapped).toEqual([]);
});

test('icons are imported per module, never from the Lucide barrel', () => {
  const source = fs.readFileSync(require.resolve('../App.tsx'), 'utf8');
  // The barrel re-exports ~1700 icon modules and Metro does not tree-shake them: a probe build was
  // 5.43 MB through the barrel against 2.02 MB with deep imports. This assertion is the difference.
  expect(source).not.toMatch(/from 'lucide-react-native'/);
  const imports = [...source.matchAll(/from 'lucide-react-native\/icons\/([a-z0-9-]+)'/g)].map(m => m[1]);
  expect(imports.length).toBeGreaterThan(15);
  expect(new Set(imports).size).toBe(imports.length);
  imports.forEach(module => {
    expect(fs.existsSync(path.join(__dirname, '..', 'node_modules', 'lucide-react-native', 'dist', 'esm', 'icons', module + '.mjs'))).toBe(true);
  });
});

test('the icon library is declared and the abandoned font is gone', () => {
  const repo = path.join(__dirname, '..');
  const pkg = JSON.parse(fs.readFileSync(path.join(repo, 'package.json'), 'utf8'));
  expect(pkg.dependencies['lucide-react-native']).toBeDefined();
  // react-native-svg is lucide-react-native's peer, and a native module: without it the app throws
  // at require time rather than falling back to anything.
  expect(pkg.dependencies['react-native-svg']).toBeDefined();
  // Nothing Font Awesome-shaped may survive the swap.
  expect(fs.existsSync(path.join(repo, 'assets', 'fonts'))).toBe(false);
  expect(fs.existsSync(path.join(repo, 'android', 'app', 'src', 'main', 'assets', 'fonts'))).toBe(false);
  expect(fs.readFileSync(path.join(repo, 'ios', 'AirLipa', 'Info.plist'), 'utf8')).not.toContain('UIAppFonts');
  expect(fs.readFileSync(path.join(repo, 'ios', 'AirLipa.xcodeproj', 'project.pbxproj'), 'utf8')).not.toContain('airlipa-fa7');
});
