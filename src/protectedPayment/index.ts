/**
 * Public facade for the Protected Payment engine (M06 + M05 + M08).
 *
 * Terminology control (FR-M06-09): exported helper names use "Protected Payment".
 * `escrowId` remains as the internal §6.2 terms-object field name only.
 */

import { ProtectedPaymentEngine, TRANSITION_TABLE, PROHIBITED_TRANSITIONS } from './engine';
import type {
  Actor,
  AggregateState,
  CommandEnvelope,
  CommandOutcome,
  DestinationBinding,
  Dimensions,
  EscrowTerms,
  Party,
  ProtectedPayment,
} from './types';

export { ProtectedPaymentEngine, TRANSITION_TABLE, PROHIBITED_TRANSITIONS };
export { FinancialLedger } from './ledger';
export { CHART_OF_ACCOUNTS } from './types';
export * from './types';
export { normalizeProviderStatus, PROVIDER_ID } from './provider';

export const BUYER: Party = {
  partyId: 'PTY-BUYER-NEEMA',
  displayName: 'Neema Joseph',
  verified: true,
};

export const SELLER: Party = {
  partyId: 'PTY-SELLER-AMINA',
  displayName: 'Amina Juma',
  verified: true,
};

export const ANALYST: Party = { partyId: 'PTY-ANALYST-01', displayName: 'Ops Analyst', verified: true };
export const CHECKER: Party = { partyId: 'PTY-CHECKER-01', displayName: 'Ops Manager', verified: true };

export const SELLER_DESTINATION: DestinationBinding = {
  destinationId: 'DST-NMB-0123',
  institution: 'NMB Bank',
  accountRef: '0123 4567 890',
  verified: true,
  version: 1,
};

/**
 * Pilot-scope terms (§6.15): TZS only, exact single funding, full-order protection,
 * verified payout destination, disclosed versioned fees.
 */
export function createPilotDraft(
  engine: ProtectedPaymentEngine,
  overrides: Partial<{ humanReference: string; requiredAmount: number }> = {},
): ProtectedPayment {
  return engine.createDraft({
    humanReference: overrides.humanReference ?? 'PP-4F7K-2Q',
    buyer: BUYER,
    seller: SELLER,
    currency: 'TZS',
    requiredAmount: overrides.requiredAmount ?? 100_000,
    orderSnapshot: {
      uri: `airlipa://orders/${overrides.humanReference ?? 'PP-4F7K-2Q'}`,
      // §6.2.1: the snapshot and its hash are both retained; a hash is not a substitute.
      hash: 'sha256:8f14e46fce77b1a6f5e7a0f2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6',
      items: [{ label: 'Refurbished laptop, 16GB / 512GB', quantity: 1, unitAmount: overrides.requiredAmount ?? 100_000 }],
      capturedAt: engine.isoNow(),
    },
    custodyRouteId: 'ROUTE-NMB-TRUST-01',
    fundingDeadlineSecondsFromNow: 86_400,
    acceptanceDeadlineSecondsFromNow: 604_800,
    releasePolicy: 'BUYER_CONFIRMATION',
    refundPolicy: {
      eligibilityWindowDays: 14,
      deliveryChargeRefundable: true,
      partialRefundAllowed: false,
      originalRouteRequired: true,
    },
    disputePolicyVersion: 'DISPUTE-POLICY-v1.2',
    feePolicyVersion: {
      version: 'FEE-POLICY-v3.1',
      platformFeeBps: 300,
      partnerFeeBps: 200,
      taxBps: 100,
      disclosedBeforeAcceptance: true,
    },
    taxPolicyVersion: 'TAX-POLICY-v1.0',
    sellerDestination: SELLER_DESTINATION,
    releaseWindowElapsedAllowed: false,
  });
}

export const buyerActor: Actor = { id: BUYER.partyId, role: 'BUYER' };
export const sellerActor: Actor = { id: SELLER.partyId, role: 'SELLER' };
export const analystActor: Actor = { id: ANALYST.partyId, role: 'ANALYST' };
export const schedulerActor: Actor = { id: 'scheduler@airlipa.one', role: 'SYSTEM_SCHEDULER' };
export const webhookActor: Actor = { id: 'provider-webhook', role: 'PROVIDER_WEBHOOK' };
export const financeOpsActor: Actor = { id: 'finance-ops', role: 'FINANCE_OPS' };
export const supportActor: Actor = { id: 'support-agent', role: 'SUPPORT' };

let counter = 0;
export function envelope(
  protectedPayment: ProtectedPayment,
  actor: Actor,
  reason?: string,
): CommandEnvelope {
  counter += 1;
  return {
    protectedPaymentId: protectedPayment.escrowId,
    actor,
    expectedVersion: protectedPayment.version,
    idempotencyKey: `key-${counter}`,
    correlationId: `COR-${counter}`,
    reason,
  };
}

/** Human-readable lifecycle order used by the UI progress rail. */
export const LIFECYCLE_STAGES: Array<{ state: AggregateState; label: string; customerCopy: string }> = [
  { state: 'DRAFT', label: 'Terms', customerCopy: 'Agreement being prepared' },
  { state: 'PAYMENT_PENDING', label: 'Funding', customerCopy: 'Waiting for your payment to reach the licensed partner' },
  { state: 'FUNDED_PROTECTED', label: 'Protected', customerCopy: 'Money is held by our licensed partner, not the seller' },
  { state: 'FULFILMENT_IN_PROGRESS', label: 'Delivery', customerCopy: 'The seller is fulfilling your order' },
  { state: 'AWAITING_ACCEPTANCE', label: 'Confirm', customerCopy: 'Confirm the order to release, or raise a dispute' },
  { state: 'DISPUTE_FROZEN', label: 'Disputed', customerCopy: 'The disputed amount is frozen while we investigate' },
  { state: 'OUTCOME_COMMITTED', label: 'Committed', customerCopy: 'Our ledger records where the money should go' },
  { state: 'EXECUTION_PENDING', label: 'Paying out', customerCopy: 'The licensed partner is moving the money' },
  { state: 'EXECUTION_EXCEPTION', label: 'Review', customerCopy: 'We are verifying the payment with the provider' },
  { state: 'SETTLED', label: 'Settled', customerCopy: 'Payment is final and reconciled' },
  { state: 'CANCELLED', label: 'Cancelled', customerCopy: 'No money moved' },
  { state: 'EXPIRED', label: 'Expired', customerCopy: 'The funding window closed' },
  { state: 'FUNDING_EXCEPTION', label: 'Review', customerCopy: 'Unexpected money arrived and is safely quarantined' },
];

export function stageFor(state: AggregateState): (typeof LIFECYCLE_STAGES)[number] {
  return LIFECYCLE_STAGES.find(stage => stage.state === state) ?? LIFECYCLE_STAGES[0];
}

/** §6.5: never tell a seller they have been "paid" before provider confirmation. */
export function customerStatusLine(
  payment: ProtectedPayment,
  viewer: 'BUYER' | 'SELLER',
): string {
  const held = payment.allocations.unallocatedProtected;
  switch (payment.state) {
    case 'DRAFT':
      return viewer === 'BUYER'
        ? 'Review the terms. Nothing is charged until you accept and fund.'
        : 'Waiting for the buyer to accept and fund the agreement.';
    case 'PAYMENT_PENDING':
      return viewer === 'BUYER'
        ? 'Accept the terms, then pay through the licensed provider.'
        : 'Funds have not reached the safeguarded account yet.';
    case 'FUNDED_PROTECTED':
      return viewer === 'BUYER'
        ? `TZS ${held.toLocaleString('en-US')} is protected. Release it only when you confirm delivery.`
        : 'Your payment is funded and protected. You have not been paid yet.';
    case 'FULFILMENT_IN_PROGRESS':
      return 'The seller has started. Your money is still protected.';
    case 'AWAITING_ACCEPTANCE':
      return viewer === 'BUYER'
        ? 'Delivery was verified. Confirm to release, or raise a dispute before the window closes.'
        : 'Waiting for the buyer to confirm. We will tell you as soon as it releases.';
    case 'DISPUTE_FROZEN':
      return `TZS ${payment.allocations.disputeFrozen.toLocaleString('en-US')} is frozen while an independent analyst reviews the case.`;
    case 'OUTCOME_COMMITTED':
      return 'The decision is recorded in our ledger. The payout is being arranged.';
    case 'EXECUTION_PENDING':
      return 'The licensed partner is executing the transfer. This is not final until it confirms.';
    case 'EXECUTION_EXCEPTION':
      return 'We are verifying this payment with the provider. No duplicate transfer will be sent.';
    case 'FUNDING_EXCEPTION':
      return 'Money arrived outside the normal window. It is quarantined and being returned safely.';
    case 'SETTLED':
      return viewer === 'BUYER' ? 'Settled and reconciled. Your agreement is complete.' : 'Paid out and reconciled.';
    case 'CANCELLED':
      return 'Cancelled before any money was confirmed as received.';
    case 'EXPIRED':
      return 'The funding window closed with no payment confirmed.';
    default:
      return '';
  }
}

export type { CommandOutcome, Dimensions, EscrowTerms };

export * from './share';
export * from './qr';

/**
 * Presentation view over the engine's read-only share projection. The engine returns machine
 * states; label mapping lives here so `engine.ts` never imports this module (that would be a
 * cycle) and so every channel renders the same words for a given state — which is the whole point
 * of the channel-parity rule. A recipient sees the neutral customer copy for the state, never a
 * party-specific balance.
 */
export function describeSharedAgreement(
  engine: ProtectedPaymentEngine,
  token: string,
  nowIso?: string,
): {
  status: 'ACTIVE' | 'EXPIRED' | 'REVOKED' | 'UNKNOWN_TOKEN';
  message: string;
  stateLabel?: string;
  statusLine?: string;
  view?: ReturnType<ProtectedPaymentEngine['openSharedAgreement']>['view'];
} {
  const result = engine.openSharedAgreement(token, nowIso);
  if (result.status !== 'ACTIVE' || result.view === undefined) {
    return { status: result.status, message: result.message };
  }
  const stage = stageFor(result.view.state);
  return {
    status: result.status,
    message: result.message,
    stateLabel: stage.label,
    statusLine: stage.customerCopy,
    view: result.view,
  };
}
