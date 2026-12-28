import { Platform } from 'react-native';

const API_BASE_URL =
  Platform.OS === 'android'
    ? 'http://10.0.2.2:8000/api'
    : 'http://127.0.0.1:8000/api';

export type ApiUser = {
  id: number;
  name: string;
  email: string;
  phone: string | null;
};

export type ApiTransaction = {
  id: string;
  title: string;
  detail: string;
  amount: number;
  fee: number;
  kind: 'sent' | 'deposit' | 'bill';
  status: string;
  date: string;
  at: string;
};

export type ApiDashboard = {
  user: ApiUser;
  wallet: { balance: number; currency: 'TZS' };
  transactions: ApiTransaction[];
};

export type AuthResult = ApiDashboard & { token: string };

export type WalletActionResult = {
  transaction: ApiTransaction;
  wallet: ApiDashboard['wallet'];
};

async function request<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PUT';
    token?: string;
    body?: Record<string, string | number>;
  } = {},
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method: options.method ?? 'GET',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      },
      ...(options.body ? { body: JSON.stringify(options.body) } : {}),
    });
  } catch {
    throw new Error(
      `Could not reach the AirLipa API at ${API_BASE_URL}. Start the Laravel server and check the API URL for this device.`,
    );
  }

  let decoded: unknown;
  try {
    decoded = await response.json();
  } catch {
    throw new Error('The AirLipa API returned an invalid response.');
  }
  if (typeof decoded !== 'object' || decoded === null || Array.isArray(decoded)) {
    throw new Error('The AirLipa API returned an invalid response.');
  }
  const payload = decoded as Record<string, unknown>;

  if (!response.ok) {
    const errors = payload.errors;
    const firstValidationMessage =
      typeof errors === 'object' && errors !== null
        ? Object.values(errors as Record<string, unknown>).find(
            value => Array.isArray(value) && typeof value[0] === 'string',
          )
        : undefined;
    const message = Array.isArray(firstValidationMessage)
      ? firstValidationMessage[0]
      : typeof payload.message === 'string'
        ? payload.message
        : 'The request could not be completed.';
    throw new Error(message);
  }

  return payload as T;
}

export function registerAccount(input: {
  name: string;
  email: string;
  phone: string;
  password: string;
  password_confirmation: string;
}): Promise<AuthResult> {
  return request<AuthResult>('/register', { method: 'POST', body: input });
}

export function loginAccount(identifier: string, password: string): Promise<AuthResult> {
  return request<AuthResult>('/login', {
    method: 'POST',
    body: { identifier, password },
  });
}

export function refreshDashboard(token: string): Promise<ApiDashboard> {
  return request<ApiDashboard>('/dashboard', { token });
}

export function updateProfile(
  token: string,
  input: { name: string; email: string; phone: string },
): Promise<{ user: ApiUser }> {
  return request<{ user: ApiUser }>('/profile', {
    method: 'PUT',
    token,
    body: input,
  });
}

export function logoutAccount(token: string): Promise<void> {
  return request<void>('/logout', { method: 'POST', token });
}

export function createSandboxTransfer(
  token: string,
  input: {
    recipient: string;
    channel: 'mobile' | 'bank';
    provider: string;
    destination: string;
    amount: number;
  },
): Promise<WalletActionResult> {
  return request<WalletActionResult>('/wallet/transfers', {
    method: 'POST',
    token,
    body: input,
  });
}

export function createSandboxDeposit(
  token: string,
  input: { provider: string; destination: string; amount: number },
): Promise<WalletActionResult> {
  return request<WalletActionResult>('/wallet/deposits', {
    method: 'POST',
    token,
    body: input,
  });
}

export function createSandboxBillPayment(
  token: string,
  input: { provider: string; reference: string; amount: number },
): Promise<WalletActionResult> {
  return request<WalletActionResult>('/wallet/bills', {
    method: 'POST',
    token,
    body: input,
  });
}
