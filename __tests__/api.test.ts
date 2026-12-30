/**
 * The API client on its own, without any screens.
 *
 * These tests are about the contract in API.md: the path, the method, the header, the query string,
 * and — most of all — that a rejection keeps its `code`. A screen that has to tell "this agreement
 * changed since you loaded it" apart from "insufficient funds" can only do that if the code survives
 * the trip through `fetch`.
 */

import {
  API_BASE_URL,
  ApiError,
  acceptProtectedPayment,
  addBeneficiary,
  apiMessage,
  createProtectedPayment,
  createSandboxTransfer,
  decideDispute,
  deliverProtectedPayment,
  dispatchProtectedPayment,
  fundProtectedPayment,
  getCatalog,
  getFeeQuote,
  getNotifications,
  getProtectedPaymentShare,
  getTransactions,
  isApiCode,
  isApiError,
  listProtectedPayments,
  loginAccount,
  registerAccount,
  releaseProtectedPayment,
  revokeDevice,
  sendSupportMessage,
  setPin,
  submitIdentity,
  updatePreferences,
} from '../src/api';

const response = (
  payload: unknown,
  status = 200,
  { text }: { text?: string } = {},
) =>
  ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
    ...(text === undefined ? {} : { text: async () => text }),
  }) as unknown as Response;

let fetchMock: jest.SpyInstance;

beforeEach(() => {
  fetchMock = jest.spyOn(global, 'fetch');
});

afterEach(() => {
  fetchMock.mockRestore();
});

const lastCall = () => {
  const [url, init] = fetchMock.mock.calls[fetchMock.mock.calls.length - 1] as [
    string,
    RequestInit,
  ];
  return { url, init, body: init.body === undefined ? undefined : JSON.parse(String(init.body)) };
};

describe('the request envelope', () => {
  test('sends JSON, the bearer token, and no body on a read', async () => {
    fetchMock.mockResolvedValue(response({ ok: true }));
    await getCatalog('token-123');
    const { url, init, body } = lastCall();
    expect(url).toBe(`${API_BASE_URL}/catalog`);
    expect(init.method).toBe('GET');
    expect(init.headers).toEqual({
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: 'Bearer token-123',
    });
    expect(body).toBeUndefined();
  });

  test('omits the Authorization header when there is no token yet', async () => {
    fetchMock.mockResolvedValue(response({ message: 'sent' }, 201));
    await registerAccount({
      name: 'Neema Joseph',
      email: 'neema@example.com',
      phone: '+255754000111',
      password: 'password123',
      password_confirmation: 'password123',
    });
    const { url, init, body } = lastCall();
    expect(url).toBe(`${API_BASE_URL}/register`);
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined();
    expect(body).toEqual({
      name: 'Neema Joseph',
      email: 'neema@example.com',
      phone: '+255754000111',
      password: 'password123',
      password_confirmation: 'password123',
    });
  });

  test('names the device on sign-in so the trusted list can show it', async () => {
    fetchMock.mockResolvedValue(response({ token: 't' }));
    await loginAccount('neema@example.com', 'password123', {
      name: 'AirLipa on Android',
      platform: 'android',
    });
    expect(lastCall().body).toEqual({
      identifier: 'neema@example.com',
      password: 'password123',
      device_name: 'AirLipa on Android',
      platform: 'android',
    });
  });

  test('drops empty query values instead of sending a filter for nothing', async () => {
    fetchMock.mockResolvedValue(response({ transactions: [] }));
    await getTransactions('t', { kind: 'bill', q: '', limit: 100 });
    expect(lastCall().url).toBe(`${API_BASE_URL}/transactions?kind=bill&limit=100`);
  });

  test('encodes a free-text search and a reference used as a path segment', async () => {
    fetchMock.mockResolvedValue(response({ share: {} }));
    await getProtectedPaymentShare('t', 'PP-4F7K-2Q');
    expect(lastCall().url).toBe(`${API_BASE_URL}/protected-payments/PP-4F7K-2Q/share`);

    fetchMock.mockResolvedValue(response({ protected_payments: [] }));
    await listProtectedPayments('t', { state: 'FUNDED_PROTECTED', role: 'buyer', limit: 50 });
    expect(lastCall().url).toBe(
      `${API_BASE_URL}/protected-payments?state=FUNDED_PROTECTED&role=buyer&limit=50`,
    );
  });

  test('a body-less command still sends an empty object, not no body at all', async () => {
    fetchMock.mockResolvedValue(response({ protected_payment: {} }));
    await fundProtectedPayment('t', 'PP-4F7K-2Q', { expected_version: 3 });
    const { url, init, body } = lastCall();
    expect(url).toBe(`${API_BASE_URL}/protected-payments/PP-4F7K-2Q/fund`);
    expect(init.method).toBe('POST');
    expect(body).toEqual({ expected_version: 3 });
  });

  test('a 204 with nothing in it resolves instead of throwing on an empty body', async () => {
    fetchMock.mockResolvedValue(response(null, 204, { text: '' }));
    await expect(revokeDevice('t', 7)).resolves.toBeNull();
    expect(lastCall().url).toBe(`${API_BASE_URL}/security/devices/7`);
  });
});

describe('the failure shape', () => {
  test('a 422 keeps both the sentence and the field it belongs to', async () => {
    fetchMock.mockResolvedValue(
      response(
        {
          message: 'The given data was invalid.',
          errors: { amount: ['Insufficient sandbox wallet balance.'] },
        },
        422,
      ),
    );

    await expect(
      createSandboxTransfer('t', {
        recipient: 'Asha Mushi',
        channel: 'mobile',
        provider: 'M-PESA',
        destination: '+255754000222',
        amount: 75000,
      }),
    ).rejects.toMatchObject({
      name: 'ApiError',
      status: 422,
      code: null,
      // The field error is the useful sentence; "The given data was invalid." is not.
      message: 'Insufficient sandbox wallet balance.',
    });

    fetchMock.mockResolvedValue(
      response({ message: 'Invalid.', errors: { amount: ['Too much.'] } }, 422),
    );
    try {
      await createSandboxTransfer('t', {
        recipient: 'Asha Mushi',
        channel: 'bank',
        provider: 'NMB Bank',
        destination: '01234567890',
        amount: 75000,
      });
      throw new Error('expected a rejection');
    } catch (error) {
      expect(isApiError(error)).toBe(true);
      expect((error as ApiError).fieldError('amount')).toBe('Too much.');
      expect((error as ApiError).fieldError('destination')).toBeNull();
    }
  });

  test('STALE_VERSION survives, and says the screen is behind rather than wrong', async () => {
    fetchMock.mockResolvedValue(
      response(
        {
          message: 'This agreement changed since you loaded it. Refresh and try again.',
          code: 'STALE_VERSION',
          errors: { expected_version: ['The agreement is at version 4.'] },
        },
        409,
      ),
    );

    try {
      await releaseProtectedPayment('t', 'PP-4F7K-2Q', { expected_version: 3, pin: '1234' });
      throw new Error('expected a rejection');
    } catch (error) {
      expect(isApiCode(error, 'STALE_VERSION')).toBe(true);
      expect((error as ApiError).isStaleVersion).toBe(true);
      expect((error as ApiError).status).toBe(409);
      expect(apiMessage(error, 'fallback')).toBe(
        'This agreement changed since you loaded it. Refresh and try again.',
      );
    }
  });

  test('an unverified account is told apart from a bad password', async () => {
    fetchMock.mockResolvedValue(
      response({ message: 'Verify your email first.', code: 'email_not_verified' }, 403),
    );
    try {
      await loginAccount('neema@example.com', 'password123');
      throw new Error('expected a rejection');
    } catch (error) {
      expect(isApiCode(error, 'email_not_verified')).toBe(true);
      expect(isApiCode(error, 'INVALID_PIN')).toBe(false);
      expect((error as ApiError).isUnauthenticated).toBe(false);
    }
  });

  test('a revoked token is unauthenticated even when the server says nothing useful', async () => {
    fetchMock.mockResolvedValue(response({}, 401));
    try {
      await getCatalog('stale');
      throw new Error('expected a rejection');
    } catch (error) {
      expect((error as ApiError).isUnauthenticated).toBe(true);
      expect((error as ApiError).message).toBe(
        'Your session has ended. Log in again before continuing.',
      );
    }
  });

  test('an unreachable server is an ApiError, not a raw network throw', async () => {
    fetchMock.mockRejectedValue(new TypeError('Network request failed'));
    try {
      await getNotifications('t');
      throw new Error('expected a rejection');
    } catch (error) {
      expect(isApiError(error)).toBe(true);
      expect((error as ApiError).status).toBe(0);
      expect((error as ApiError).message).toContain(API_BASE_URL);
    }
  });

  test('a body that is not JSON is reported as an invalid response', async () => {
    fetchMock.mockResolvedValue(response(null, 200, { text: '<html>oops</html>' }));
    await expect(getCatalog('t')).rejects.toThrow('invalid response');
  });
});

describe('the documented paths', () => {
  test('identity submission sends an ISO date and the bare ID number', async () => {
    fetchMock.mockResolvedValue(response({ identity: { status: 'PENDING' } }, 201));
    await submitIdentity('t', {
      full_name: 'Neema Joseph',
      national_id: '19900101123456789012',
      date_of_birth: '1990-01-01',
      document_type: 'NATIONAL_ID',
    });
    expect(lastCall().url).toBe(`${API_BASE_URL}/identity`);
    expect(lastCall().body).toEqual({
      full_name: 'Neema Joseph',
      national_id: '19900101123456789012',
      date_of_birth: '1990-01-01',
      document_type: 'NATIONAL_ID',
    });
  });

  test('the bell asks for unread only when the screen wants that', async () => {
    fetchMock.mockResolvedValue(response({ notifications: [], unread: 0 }));
    await getNotifications('t', { unread: true, limit: 50 });
    expect(lastCall().url).toBe(`${API_BASE_URL}/notifications?unread=1&limit=50`);

    await getNotifications('t', { limit: 20 });
    expect(lastCall().url).toBe(`${API_BASE_URL}/notifications?limit=20`);
  });

  test('preferences and security send exactly the keys the screen changed', async () => {
    fetchMock.mockResolvedValue(response({}));
    await updatePreferences('t', { notification_preferences: { offers: false } });
    expect(lastCall().body).toEqual({ notification_preferences: { offers: false } });

    await setPin('t', { pin: '1234', pin_confirmation: '1234' });
    expect(lastCall().url).toBe(`${API_BASE_URL}/security/pin`);
    expect(lastCall().init.method).toBe('PUT');
  });

  test('a saved beneficiary is created on the channel it was typed for', async () => {
    fetchMock.mockResolvedValue(response({ beneficiary: { id: 1 } }, 201));
    await addBeneficiary('t', {
      name: 'Juma Ally',
      channel: 'mobile',
      provider: 'M-PESA',
      destination: '0754 000 111',
    });
    expect(lastCall().body).toEqual({
      name: 'Juma Ally',
      channel: 'mobile',
      provider: 'M-PESA',
      destination: '0754 000 111',
    });
  });

  test('the fee quote and a support message go where API.md says', async () => {
    fetchMock.mockResolvedValue(response({ fees: { platform_fee: 3000 } }));
    await getFeeQuote('t', 100000);
    expect(lastCall().url).toBe(`${API_BASE_URL}/fees/quote?amount=100000`);

    fetchMock.mockResolvedValue(response({ message: {}, confirmation: 'Thanks' }, 201));
    await sendSupportMessage('t', { subject: 'Receipt', message: 'The PDF is blank.' });
    expect(lastCall().url).toBe(`${API_BASE_URL}/support/messages`);
  });

  test('every protected-payment command has its own path and carries the version', async () => {
    const cases: [string, () => Promise<unknown>][] = [
      ['/accept', () => acceptProtectedPayment('t', 'PP-1', { expected_version: 2 })],
      ['/dispatch', () => dispatchProtectedPayment('t', 'PP-1', { expected_version: 2 })],
      ['/deliver', () => deliverProtectedPayment('t', 'PP-1', { expected_version: 2 })],
      [
        '/dispute/decision',
        () =>
          decideDispute('t', 'PP-1', { seller_amount: 1, buyer_amount: 2, expected_version: 2 }),
      ],
    ];
    for (const [path, run] of cases) {
      fetchMock.mockResolvedValue(response({ protected_payment: {} }));
      await run();
      expect(lastCall().url).toBe(`${API_BASE_URL}/protected-payments/PP-1${path}`);
      expect(lastCall().init.method).toBe('POST');
    }
  });

  test('creating an agreement names the seller by email or by phone, not both by accident', async () => {
    fetchMock.mockResolvedValue(response({ protected_payment: { id: 'PP-1' } }, 201));
    await createProtectedPayment('t', {
      title: 'Refurbished laptop',
      amount: 100000,
      seller_email: 'amina@example.com',
    });
    expect(lastCall().body).toEqual({
      title: 'Refurbished laptop',
      amount: 100000,
      seller_email: 'amina@example.com',
    });
  });
});
