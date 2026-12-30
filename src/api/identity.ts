/**
 * Identity review.
 *
 * The protected-payment API refuses to open an agreement until the buyer's identity is verified
 * (`IDENTITY_REQUIRED`), so this is a gate rather than a settings page. The national ID goes out on
 * submission and never comes back: the server keeps it encrypted and returns a masked tail, which
 * is the only form the app is allowed to render.
 */

import { request } from './client';
import type { ApiIdentity, IdentityDocumentType } from './types';

export type SubmitIdentityInput = {
  full_name: string;
  national_id: string;
  /** ISO `YYYY-MM-DD`. The screen collects DD/MM/YYYY and converts at the edge. */
  date_of_birth: string;
  document_type: IdentityDocumentType;
  document_reference?: string;
};

export function getIdentity(token: string): Promise<{ identity: ApiIdentity }> {
  return request<{ identity: ApiIdentity }>('/identity', { token });
}

export function submitIdentity(
  token: string,
  input: SubmitIdentityInput,
): Promise<{ identity: ApiIdentity }> {
  return request<{ identity: ApiIdentity }>('/identity', { method: 'POST', token, body: input });
}

/** Operations-only: accept or reject someone else's submission. */
export function reviewIdentity(
  token: string,
  userId: number,
  input: { status: 'VERIFIED' | 'REJECTED'; rejection_reason?: string },
): Promise<{ identity: ApiIdentity }> {
  return request<{ identity: ApiIdentity }>(`/identity/${userId}/review`, {
    method: 'PUT',
    token,
    body: input,
  });
}
