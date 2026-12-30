/**
 * Protected payments: the agreement, its six-step timeline, and the commands that move it.
 *
 * The server owns the state machine. A screen does two things and nothing else:
 *
 *   - renders `timeline`, which always carries all six steps with `done` / `current` / `todo`, and
 *   - enables exactly the buttons `actions` allows, because the flags are computed for *this* caller
 *     — the buyer sees `can_release`, the seller sees `can_deliver`, and neither sees the other's.
 *
 * Every command accepts `expected_version`. Send the `version` the screen last rendered: if the
 * agreement moved in the meantime the call fails with `STALE_VERSION` instead of acting on a state
 * the person never saw. That is the difference between a stale screen and a double release.
 */

import { request } from './client';
import type {
  CreateProtectedPaymentInput,
  DisputeDecisionInput,
  DisputeReasonCode,
  ExpectedVersion,
  ProtectedPaymentListResult,
  ProtectedPaymentResult,
  ProtectedPaymentShare,
  ProtectedPaymentState,
} from './types';

export type ProtectedPaymentQuery = {
  state?: ProtectedPaymentState;
  role?: 'buyer' | 'seller' | 'all';
  limit?: number;
};

export function listProtectedPayments(
  token: string,
  query: ProtectedPaymentQuery = {},
): Promise<ProtectedPaymentListResult> {
  return request<ProtectedPaymentListResult>('/protected-payments', {
    token,
    query: { ...query },
  });
}

export function createProtectedPayment(
  token: string,
  input: CreateProtectedPaymentInput,
): Promise<ProtectedPaymentResult> {
  return request<ProtectedPaymentResult>('/protected-payments', {
    method: 'POST',
    token,
    body: input,
  });
}

export function getProtectedPayment(
  token: string,
  reference: string,
): Promise<ProtectedPaymentResult> {
  return request<ProtectedPaymentResult>(
    `/protected-payments/${encodeURIComponent(reference)}`,
    { token },
  );
}

/**
 * The share artifacts for an agreement: a deep link and the approved message.
 *
 * The link opens the agreement for a signed-in party; it is not a capability, so it is safe to send
 * over WhatsApp. The message is the server's, and it carries the not-proof-of-payment line — do not
 * compose a replacement on the device.
 */
export function getProtectedPaymentShare(
  token: string,
  reference: string,
): Promise<{ share: ProtectedPaymentShare }> {
  return request<{ share: ProtectedPaymentShare }>(
    `/protected-payments/${encodeURIComponent(reference)}/share`,
    { token },
  );
}

function command<TBody extends object>(
  token: string,
  reference: string,
  path: string,
  body: TBody,
): Promise<ProtectedPaymentResult> {
  return request<ProtectedPaymentResult>(
    `/protected-payments/${encodeURIComponent(reference)}${path}`,
    { method: 'POST', token, body },
  );
}

export type AcceptInput = ExpectedVersion & {
  channel?: 'mobile' | 'sms' | 'whatsapp' | 'link' | string;
  language?: string;
};

export function acceptProtectedPayment(
  token: string,
  reference: string,
  input: AcceptInput = {},
): Promise<ProtectedPaymentResult> {
  return command(token, reference, '/accept', input);
}

/** Debits the buyer's wallet and moves the money into protection. */
export function fundProtectedPayment(
  token: string,
  reference: string,
  input: ExpectedVersion = {},
): Promise<ProtectedPaymentResult> {
  return command(token, reference, '/fund', input);
}

export function dispatchProtectedPayment(
  token: string,
  reference: string,
  input: ExpectedVersion & { courier_reference?: string } = {},
): Promise<ProtectedPaymentResult> {
  return command(token, reference, '/dispatch', input);
}

/** Delivery needs a courier reference: the API refuses it with `EVIDENCE_REQUIRED` without one. */
export function deliverProtectedPayment(
  token: string,
  reference: string,
  input: ExpectedVersion & { courier_reference?: string } = {},
): Promise<ProtectedPaymentResult> {
  return command(token, reference, '/deliver', input);
}

/** Pays the seller. `pin` is required by the server when the account has a PIN set. */
export function releaseProtectedPayment(
  token: string,
  reference: string,
  input: ExpectedVersion & { reason?: string; pin?: string } = {},
): Promise<ProtectedPaymentResult> {
  return command(token, reference, '/release', input);
}

/** Refunds the buyer and settles the agreement. */
export function declineProtectedPayment(
  token: string,
  reference: string,
  input: ExpectedVersion = {},
): Promise<ProtectedPaymentResult> {
  return command(token, reference, '/decline', input);
}

export function cancelProtectedPayment(
  token: string,
  reference: string,
  input: ExpectedVersion = {},
): Promise<ProtectedPaymentResult> {
  return command(token, reference, '/cancel', input);
}

export type DisputeInput = ExpectedVersion & {
  reason_code: DisputeReasonCode;
  description?: string;
  amount?: number;
  evidence_refs?: string[];
};

export function disputeProtectedPayment(
  token: string,
  reference: string,
  input: DisputeInput,
): Promise<ProtectedPaymentResult> {
  return command(token, reference, '/dispute', input);
}

export function withdrawDispute(
  token: string,
  reference: string,
  input: ExpectedVersion = {},
): Promise<ProtectedPaymentResult> {
  return command(token, reference, '/dispute/withdraw', input);
}

/** Operations only: the split must add up to the frozen amount, or `AMOUNT_MISMATCH`. */
export function decideDispute(
  token: string,
  reference: string,
  input: DisputeDecisionInput,
): Promise<ProtectedPaymentResult> {
  return command(token, reference, '/dispute/decision', input);
}
