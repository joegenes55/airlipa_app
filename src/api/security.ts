/**
 * PIN, biometrics and the devices holding a token.
 *
 * The PIN is checked by the server, not by comparing strings on the phone: `/security/pin/verify`
 * answers `{ valid: true }` or `422 INVALID_PIN`, and a release which requires a PIN sends it along
 * with the command. The device list is how a stolen phone gets cut off — revoking a device revokes
 * its token.
 */

import { request } from './client';
import type { ApiDevice, ApiSecurity } from './types';

export function getSecurity(token: string): Promise<{ security: ApiSecurity }> {
  return request<{ security: ApiSecurity }>('/security', { token });
}

export function setPin(
  token: string,
  input: { pin: string; pin_confirmation: string; current_pin?: string },
): Promise<{ message?: string }> {
  return request<{ message?: string }>('/security/pin', { method: 'PUT', token, body: input });
}

export function verifyPin(token: string, pin: string): Promise<{ valid: boolean }> {
  return request<{ valid: boolean }>('/security/pin/verify', {
    method: 'POST',
    token,
    body: { pin },
  });
}

export function setBiometrics(token: string, enabled: boolean): Promise<{ message?: string }> {
  return request<{ message?: string }>('/security/biometrics', {
    method: 'PUT',
    token,
    body: { enabled },
  });
}

export function getDevices(token: string): Promise<{ devices: ApiDevice[] }> {
  return request<{ devices: ApiDevice[] }>('/security/devices', { token });
}

export function revokeDevice(token: string, deviceId: number): Promise<void> {
  return request<void>(`/security/devices/${deviceId}`, { method: 'DELETE', token });
}
