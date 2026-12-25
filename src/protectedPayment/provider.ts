/**
 * M05 — Payment Orchestration: licensed-provider adapter.
 *
 * Implements AIR-ARCH-001 §6.5.3 provider-result normalization, FR-M05-01..09 and the
 * UC-005 authoritative-funding rules.
 *
 * Boundary (M05): "Does not hold funds, decide disputes or settle merchants."
 * Only authenticated provider evidence can establish SUCCEEDED, REVERSED or REFUNDED.
 */

import { EngineBug, ProviderStatus } from './types';

/** Raw, provider-specific statuses the adapter knows how to normalize. §6.5.3, FR-M05-04 */
export type RawProviderStatus =
  | 'API_OK'
  | 'QUEUED'
  | 'IN_PROGRESS'
  | 'SUCCESS'
  | 'SETTLED'
  | 'FAILED'
  | 'DECLINED'
  | 'REVERSED'
  | 'RETURNED'
  | 'TIMEOUT'
  | 'GATEWAY_BUSY';

const NORMALIZATION: Record<RawProviderStatus, ProviderStatus> = {
  API_OK: 'ACCEPTED',
  QUEUED: 'PENDING',
  IN_PROGRESS: 'PENDING',
  SUCCESS: 'FINAL_SUCCESS',
  // A provider "SETTLED" is treated as final only for the provider leg; aggregate
  // settlement additionally requires statement matching and reconciliation (§6.3.2).
  SETTLED: 'FINAL_SUCCESS',
  FAILED: 'AUTHORITATIVE_FAILURE',
  DECLINED: 'AUTHORITATIVE_FAILURE',
  REVERSED: 'RETURNED',
  RETURNED: 'RETURNED',
  // §6.5.3: "If a provider times out after possible submission: mark UNKNOWN."
  TIMEOUT: 'UNKNOWN',
  GATEWAY_BUSY: 'PENDING',
};

export function normalizeProviderStatus(raw: RawProviderStatus): ProviderStatus {
  const normalized = NORMALIZATION[raw];
  if (normalized === undefined) {
    throw new EngineBug(`No normalization rule for provider status "${raw}".`);
  }
  return normalized;
}

export type ProviderCallback = {
  providerEventId: string;
  providerId: string;
  providerReference: string;
  /** The Airlipa instruction this event claims to answer. */
  instructionId: string;
  rawStatus: RawProviderStatus;
  amount: number;
  currency: string;
  payerReference: string;
  signature: string;
  /** Unix seconds; used for timestamp/nonce validation. */
  timestamp: number;
  nonce: string;
  /** The unmodified payload is hashed and retained, never parsed-and-discarded. */
  rawPayload: string;
};

export type CallbackVerification = {
  authenticated: boolean;
  reason?:
    | 'OK'
    | 'BAD_SIGNATURE'
    | 'STALE_TIMESTAMP'
    | 'REPLAY_NONCE'
    | 'UNKNOWN_INSTRUCTION'
    | 'AMOUNT_MISMATCH'
    | 'CURRENCY_MISMATCH'
    | 'PAYER_MISMATCH';
};

export const PROVIDER_SIGNATURE = 'valid-signature';
export const PROVIDER_ID = 'PRIMEMATRIX-LICENSED-PSP';

/** Simulated licensed partner. In production this is an external custody account. */
export class LicensedProviderSimulator {
  private readonly seenNonces = new Set<string>();
  private readonly events: ProviderCallback[] = [];
  private clockSeconds: number;
  /** Attempts the provider accepted but has not answered; drives UNKNOWN handling. */
  private dangling = new Set<string>();
  /** Instructions the provider will answer only when queried, not by callback. */
  private queryOnly = new Set<string>();

  constructor(startClockSeconds = 1_700_000_000) {
    this.clockSeconds = startClockSeconds;
  }

  advance(seconds: number): void {
    this.clockSeconds += seconds;
  }

  now(): number {
    return this.clockSeconds;
  }

  /** Simulate a submission whose response never arrives. §6.3.7 provider timeout. */
  makeDangling(instructionId: string): void {
    this.dangling.add(instructionId);
  }

  makeQueryOnly(instructionId: string): void {
    this.queryOnly.add(instructionId);
  }

  buildCallback(input: {
    instructionId: string;
    providerReference: string;
    rawStatus: RawProviderStatus;
    amount: number;
    currency?: string;
    payerReference: string;
    signature?: string;
    nonce?: string;
  }): ProviderCallback {
    const callback: ProviderCallback = {
      providerEventId: `PEV-${this.events.length + 1}`,
      providerId: PROVIDER_ID,
      providerReference: input.providerReference,
      instructionId: input.instructionId,
      rawStatus: input.rawStatus,
      amount: input.amount,
      currency: input.currency ?? 'TZS',
      payerReference: input.payerReference,
      signature: input.signature ?? PROVIDER_SIGNATURE,
      timestamp: this.clockSeconds,
      nonce: input.nonce ?? `nonce-${this.events.length + 1}`,
      rawPayload: JSON.stringify(input),
    };
    this.events.push(callback);
    return callback;
  }

  /**
   * §6.9 provider callback controls: authenticate signature, validate timestamp and
   * nonce, detect replay, then validate amount/currency/reference before any state move.
   */
  verify(
    callback: ProviderCallback,
    expected: {
      instructionId: string;
      amount: number;
      currency: string;
      payerReference: string;
    },
  ): CallbackVerification {
    if (callback.signature !== PROVIDER_SIGNATURE) {
      return { authenticated: false, reason: 'BAD_SIGNATURE' };
    }
    if (Math.abs(this.clockSeconds - callback.timestamp) > 300) {
      return { authenticated: false, reason: 'STALE_TIMESTAMP' };
    }
    if (this.seenNonces.has(callback.nonce)) {
      // Replay detection: a duplicate is not an error, but it must not re-execute.
      return { authenticated: false, reason: 'REPLAY_NONCE' };
    }
    if (callback.instructionId !== expected.instructionId) {
      return { authenticated: false, reason: 'UNKNOWN_INSTRUCTION' };
    }
    if (callback.amount !== expected.amount) {
      return { authenticated: false, reason: 'AMOUNT_MISMATCH' };
    }
    if (callback.currency !== expected.currency) {
      return { authenticated: false, reason: 'CURRENCY_MISMATCH' };
    }
    if (callback.payerReference !== expected.payerReference) {
      return { authenticated: false, reason: 'PAYER_MISMATCH' };
    }
    this.seenNonces.add(callback.nonce);
    return { authenticated: true, reason: 'OK' };
  }

  /**
   * §6.5.3: "Query the same provider using the original reference."
   * A dangling instruction reports UNKNOWN forever; a query-only one reports its truth.
   */
  statusQuery(instructionId: string): RawProviderStatus | null {
    if (this.dangling.has(instructionId)) {
      return 'TIMEOUT';
    }
    if (this.queryOnly.has(instructionId)) {
      return 'SUCCESS';
    }
    const callback = [...this.events]
      .reverse()
      .find(event => event.instructionId === instructionId);
    return callback ? callback.rawStatus : null;
  }

  /** True only when the provider's own answer is a final success. */
  reportsFinalSuccess(instructionId: string): boolean {
    const status = this.statusQuery(instructionId);
    return status !== null && normalizeProviderStatus(status) === 'FINAL_SUCCESS';
  }
}

/**
 * §6.9: "External API calls never occur inside a journal database transaction."
 * The engine commits the journal + outbox first, then dispatches what the outbox says.
 */
export class OutboxDispatcher {
  private readonly sent: string[] = [];

  constructor(private readonly provider: LicensedProviderSimulator) {}

  get providerRef(): LicensedProviderSimulator {
    return this.provider;
  }

  /** Registers a payout/refund instruction with the provider after commit. */
  dispatch(instructionId: string): void {
    this.sent.push(instructionId);
  }

  dispatched(): string[] {
    return [...this.sent];
  }
}
