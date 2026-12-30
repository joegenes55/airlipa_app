/**
 * Account: sign-up, sign-in, the dashboard document, profile edits and the two out-of-band code
 * flows (email verification, password reset).
 *
 * `POST /register` deliberately tells you nothing about whether the address was new, and returns no
 * token — sign-in is a separate step once the email is verified. `RegisterResult` therefore keeps
 * the token optional, and `sessionFromRegister()` is the one place that decides whether a session
 * came back.
 */

import { request } from './client';
import type {
  ApiDashboard,
  ApiUser,
  AuthResult,
  ProfileResult,
  RegisterResult,
} from './types';

export type RegisterInput = {
  name: string;
  email: string;
  phone: string;
  password: string;
  password_confirmation: string;
};

export function registerAccount(input: RegisterInput): Promise<RegisterResult> {
  return request<RegisterResult>('/register', { method: 'POST', body: input });
}

/** Did this registration response already carry a session? */
export function sessionFromRegister(result: RegisterResult): AuthResult | null {
  return typeof result.token === 'string' && result.token !== '' && result.user !== undefined
    ? (result as AuthResult)
    : null;
}

export type LoginDevice = { name: string; platform: string };

export function loginAccount(
  identifier: string,
  password: string,
  device?: LoginDevice,
): Promise<AuthResult> {
  return request<AuthResult>('/login', {
    method: 'POST',
    body: {
      identifier,
      password,
      // Recorded against the token so Security → trusted devices can name the phone that holds it.
      ...(device === undefined ? {} : { device_name: device.name, platform: device.platform }),
    },
  });
}

export function refreshDashboard(token: string): Promise<ApiDashboard> {
  return request<ApiDashboard>('/dashboard', { token });
}

export function logoutAccount(token: string): Promise<void> {
  return request<void>('/logout', { method: 'POST', token });
}

export type ProfileInput = { name: string; email: string; phone: string };

export function updateProfile(token: string, input: ProfileInput): Promise<ProfileResult> {
  return request<ProfileResult>('/profile', { method: 'PUT', token, body: input });
}

/* ------------------------------------------------- codes sent out of band */

export function resendEmailVerification(email: string): Promise<void> {
  return request<void>('/verification/email/resend', { method: 'POST', body: { email } });
}

export function verifyEmail(email: string, code: string): Promise<void> {
  return request<void>('/verification/email/verify', { method: 'POST', body: { email, code } });
}

export function requestPasswordReset(email: string): Promise<void> {
  return request<void>('/password/forgot', { method: 'POST', body: { email } });
}

export function resetPassword(input: {
  email: string;
  code: string;
  password: string;
  password_confirmation: string;
}): Promise<void> {
  return request<void>('/password/reset', { method: 'POST', body: input });
}

export type { ApiUser };
