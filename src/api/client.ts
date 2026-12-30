/**
 * The one place that knows how to talk to AirLipa's API.
 *
 * Everything the screens do — register, fund a wallet, raise a dispute — goes through `request()`,
 * so the two things that must never drift are here rather than repeated per screen:
 *
 *   1. The envelope. `Accept: application/json`, a bearer token when there is one, and a body that
 *      is JSON or absent.
 *   2. The failure shape. The API rejects with `{ message, code?, errors? }`; a `code` is the
 *      contract a screen may branch on (`STALE_VERSION` means refresh, `INSUFFICIENT_FUNDS` means
 *      say so on the amount field) while a bare `errors` map is Laravel's 422 and only ever a
 *      human-readable sentence.
 *
 * A raw `Error` carrying `message` loses the code, and losing the code is how an app ends up telling
 * someone "Invalid request" when the truth was "this agreement changed since you loaded it".
 */

import { Platform } from 'react-native';

/**
 * Where the Laravel sandbox lives.
 *
 * The Android emulator reaches the host machine at 10.0.2.2 and the iOS simulator shares the
 * host's loopback, which is why the default differs by platform. On a physical phone neither
 * address exists — point this at the computer's LAN IP (`http://192.168.1.20:8000/api`) and restart
 * Metro.
 */
export const API_BASE_URL =
  Platform.OS === 'android' ? 'http://10.0.2.2:8000/api' : 'http://127.0.0.1:8000/api';

/** The rejection codes API.md defines, and nothing else. */
export type ApiErrorCode =
  | 'email_not_verified'
  | 'IDENTITY_REQUIRED'
  | 'IDENTITY_ALREADY_VERIFIED'
  | 'UNAUTHORIZED_ACTOR'
  | 'STATE_CONFLICT'
  | 'STALE_VERSION'
  | 'INSUFFICIENT_FUNDS'
  | 'AMOUNT_OUT_OF_RANGE'
  | 'AMOUNT_MISMATCH'
  | 'SELLER_NOT_FOUND'
  | 'SELLER_NOT_VERIFIED'
  | 'SELLER_REQUIRED'
  | 'SAME_PARTY'
  | 'EVIDENCE_REQUIRED'
  | 'INVALID_PIN'
  | 'FUNDING_WINDOW_CLOSED'
  | 'TOO_MANY_OPEN_AGREEMENTS'
  | 'ACTIVE_DISPUTE'
  | 'POLICY_NOT_SATISFIED';

export type FieldErrors = Record<string, string[]>;

export type ApiErrorInit = {
  status: number;
  code?: string | null;
  errors?: FieldErrors;
  body?: unknown;
};

/**
 * A rejected request, with the parts a screen needs kept apart.
 *
 * `code` is the machine-readable reason and may be absent (a plain 422). `errors` is keyed by
 * request field so a form can put the sentence under the box that caused it. `message` is already
 * the best single sentence to show — the first field error when there is one, because
 * "The given data was invalid." is true and useless.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string | null;
  readonly errors: FieldErrors;
  readonly body: unknown;

  constructor(message: string, init: ApiErrorInit) {
    super(message);
    this.name = 'ApiError';
    this.status = init.status;
    this.code = init.code ?? null;
    this.errors = init.errors ?? {};
    this.body = init.body ?? null;
  }

  /** The sentence recorded against one field, if the server blamed one. */
  fieldError(field: string): string | null {
    return this.errors[field]?.[0] ?? null;
  }

  /**
   * The agreement moved under this screen. The caller needs to re-read the agreement, not retry
   * blindly — a retry against a state the user never saw is how a double release happens.
   */
  get isStaleVersion(): boolean {
    return this.code === 'STALE_VERSION';
  }

  /** No token, or one that has been revoked: the only correct move is back to sign-in. */
  get isUnauthenticated(): boolean {
    return this.status === 401;
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

/** Branch on a documented rejection code without unwrapping the error at every call site. */
export function isApiCode(error: unknown, code: ApiErrorCode): boolean {
  return isApiError(error) && error.code === code;
}

/** One sentence for a person: the API's own when it gave one, the caller's fallback otherwise. */
export function apiMessage(error: unknown, fallback: string): string {
  if (isApiError(error)) {
    return error.message;
  }
  if (error instanceof Error && error.message !== '') {
    return error.message;
  }
  return fallback;
}

export type QueryValue = string | number | boolean | null | undefined;

function buildQuery(query?: Record<string, QueryValue>): string {
  if (query === undefined) {
    return '';
  }
  const pairs: string[] = [];
  for (const [key, value] of Object.entries(query)) {
    // Omitted, not "": an absent filter must not become `?kind=`, which the API would read as a
    // filter for the empty kind and answer with nothing.
    if (value === undefined || value === null || value === '') {
      continue;
    }
    pairs.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
  }
  return pairs.length === 0 ? '' : `?${pairs.join('&')}`;
}

async function readJson(response: Response): Promise<unknown> {
  // 204 and an empty 200 are both legal for commands which answer with no document.
  const text = await response.text?.();
  if (text === undefined) {
    try {
      return await response.json();
    } catch {
      return null;
    }
  }
  if (text.trim() === '') {
    return null;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new ApiError('The AirLipa API returned an invalid response.', {
      status: response.status,
    });
  }
}

function firstValidationMessage(errors: unknown): string | undefined {
  if (typeof errors !== 'object' || errors === null) {
    return undefined;
  }
  for (const value of Object.values(errors as Record<string, unknown>)) {
    if (Array.isArray(value) && typeof value[0] === 'string') {
      return value[0];
    }
  }
  return undefined;
}

function toApiError(status: number, body: unknown): ApiError {
  const payload =
    typeof body === 'object' && body !== null && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : {};

  const errors: FieldErrors = {};
  if (typeof payload.errors === 'object' && payload.errors !== null) {
    for (const [field, value] of Object.entries(payload.errors as Record<string, unknown>)) {
      if (Array.isArray(value)) {
        errors[field] = value.map(item => String(item));
      }
    }
  }

  const code = typeof payload.code === 'string' ? payload.code : null;
  const message = typeof payload.message === 'string' ? payload.message : '';

  /*
   * Two kinds of rejection, two ways to read them.
   *
   * A coded rejection (`STALE_VERSION`, `INSUFFICIENT_FUNDS`) is a sentence written for this moment —
   * "This agreement changed since you loaded it" — and its `errors` entry is machinery about the
   * field. A bare Laravel 422 says only "The given data was invalid.", so there the field error *is*
   * the message. Picking the wrong one either hides the reason or shows a person a version number.
   */
  const best =
    code !== null
      ? message !== ''
        ? message
        : (firstValidationMessage(payload.errors) ?? '')
      : (firstValidationMessage(payload.errors) ?? message);

  const resolved =
    best !== ''
      ? best
      : status === 401
        ? 'Your session has ended. Log in again before continuing.'
        : 'The request could not be completed.';

  return new ApiError(resolved, { status, code, errors, body });
}

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'DELETE';

export type RequestOptions = {
  method?: HttpMethod;
  token?: string | null;
  body?: unknown;
  query?: Record<string, QueryValue>;
};

/**
 * Send one request and return the decoded document.
 *
 * A non-JSON body is an error rather than a silent `undefined`, because every screen downstream
 * would then render a blank — and a blank dashboard reads as "your money is gone", not "the server
 * misbehaved".
 */
export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const url = `${API_BASE_URL}${path}${buildQuery(options.query)}`;

  let response: Response;
  try {
    response = await fetch(url, {
      method: options.method ?? 'GET',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
  } catch {
    throw new ApiError(
      `Could not reach the AirLipa API at ${API_BASE_URL}. Start the Laravel server and check the API URL for this device.`,
      { status: 0 },
    );
  }

  const body = await readJson(response);
  if (!response.ok) {
    throw toApiError(response.status, body);
  }
  return body as T;
}
