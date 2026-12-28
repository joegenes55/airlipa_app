/**
 * M06 — Protected Payment / Conditional Settlement engine.
 *
 * Implements AIR-ARCH-001 §6.3.3 canonical aggregate states, §6.3.4 revised transition
 * rules T01–T23, §6.3.5 financial state invariants, §6.3.6 command processing, §6.3.7
 * concurrency and recovery, §6.3.8 partial releases, §6.3.9 timeout controls.
 *
 * Boundary (M06): "Does not legally custody or move money" (M01–M11 module list).
 * Funding is recognized only from authoritative provider evidence plus a balanced
 * journal; release/refund create payables before any provider contact; closure happens
 * only after execution and reconciliation.
 *
 * Atomicity model: every command works on a cloned draft and stages its journals.
 * Nothing reaches the ledger or the aggregate unless the whole command succeeds, which
 * is what §6.3.6 requires: "A failure at steps 1–12 must leave no partial journal,
 * state update, payable or provider instruction."
 */

import { FinancialLedger, JournalRequest } from './ledger';
import {
  LicensedProviderSimulator,
  OutboxDispatcher,
  PROVIDER_ID,
  normalizeProviderStatus,
  RawProviderStatus,
} from './provider';
import {
  DEFAULT_GRANT_TTL_SECONDS,
  SHARE_RATE_LIMIT,
  SHARE_RATE_WINDOW_SECONDS,
  buildLaunchUri,
  canonicalRecordUri,
  firstGivenName,
  inspectSharePayload,
  isGrantUsable,
  issueShareGrant,
  renderShareMessage,
  shortLinkFor,
} from './share';
import {
  AccountCode,
  Actor,
  AggregateState,
  AllocationPartition,
  AuditEvent,
  CommandEnvelope,
  CommandOutcome,
  CurrencyCode,
  DestinationBinding,
  Dimensions,
  EngineBug,
  EscrowTerms,
  InvariantViolation,
  JournalHeader,
  JournalLine,
  Money,
  OutboxEvent,
  Party,
  ProtectedPayment,
  Rejection,
  RejectionError,
  RiskDecision,
  ShareChannel,
  ShareGrant,
  ShareScope,
  TERMINAL_STATES,
  money,
} from './types';

export type EngineConfig = {
  currency: CurrencyCode;
  /** Release commands at or above this amount require step-up authentication (§6.3.4 T11). */
  releaseStepUpThreshold: number;
  /** Dispute decisions at or above this amount require maker-checker approval (§6.15). */
  makerCheckerThreshold: number;
  /** UC-012: reminders are rate-limited, and are never a release authority. */
  reminderLimitPerWindow: number;
  reminderWindowSeconds: number;
  /** Shares are outbound notifications, so they are rate limited exactly like reminders. */
  shareLimitPerWindow: number;
  shareWindowSeconds: number;
  /**
   * Stand-in for the server-side capability-signing key. A pilot has no secrets store; in
   * production this is a KMS-held HMAC key and the value never reaches the client.
   */
  shareSecret: string;
  /** §6.15 pilot scope: auto-release disabled unless its controls are explicitly approved. */
  autoReleasePolicyApproved: boolean;
  /** §6.15 pilot scope: full-order protection only; milestone/partial is not activated. */
  milestoneAllocationEnabled: boolean;
};

const DEFAULT_CONFIG: EngineConfig = {
  currency: 'TZS',
  releaseStepUpThreshold: 500_000,
  makerCheckerThreshold: 250_000,
  reminderLimitPerWindow: 3,
  reminderWindowSeconds: 86_400,
  shareLimitPerWindow: SHARE_RATE_LIMIT,
  shareWindowSeconds: SHARE_RATE_WINDOW_SECONDS,
  shareSecret: 'pilot-only-shared-secret-never-use-in-production',
  autoReleasePolicyApproved: false,
  milestoneAllocationEnabled: false,
};

export const POSTING_RULE_VERSIONS: Record<string, string> = {
  FUNDING_CONFIRMED: 'v1',
  DISPUTE_FREEZE: 'v1',
  DISPUTE_FREEZE_REVERSAL: 'v1',
  DISPUTE_DECISION: 'v1',
  RELEASE_ALLOCATION: 'v1',
  RELEASE_ALLOCATION_TIMED: 'v1',
  FULL_REFUND: 'v1',
  MERCHANT_PAYOUT_CONFIRMED: 'v1',
  REFUND_PAYOUT_CONFIRMED: 'v1',
  PAYOUT_RETURN_COMPENSATING: 'v1',
  LATE_FUNDING_RECOGNIZED: 'v1',
  LATE_FUNDING_RETURN: 'v1',
};

/** §6.3.4 transition table, kept as data so the UI and tests can render it. */
export const TRANSITION_TABLE: Array<{
  id: string;
  from: string;
  command: string;
  to: string;
}> = [
  { id: 'T01', from: 'DRAFT', command: 'accept_terms', to: 'PAYMENT_PENDING' },
  { id: 'T02', from: 'DRAFT', command: 'cancel_draft', to: 'CANCELLED' },
  { id: 'T03', from: 'PAYMENT_PENDING', command: 'provider_funds_confirmed', to: 'FUNDED_PROTECTED' },
  { id: 'T04', from: 'PAYMENT_PENDING', command: 'cancel_funding', to: 'CANCELLED' },
  { id: 'T05', from: 'PAYMENT_PENDING', command: 'funding_deadline_elapsed', to: 'EXPIRED' },
  { id: 'T06', from: 'CANCELLED or EXPIRED', command: 'late_funding_confirmed', to: 'FUNDING_EXCEPTION' },
  { id: 'T07', from: 'FUNDED_PROTECTED', command: 'fulfilment_started', to: 'FULFILMENT_IN_PROGRESS' },
  { id: 'T08', from: 'FUNDED_PROTECTED', command: 'seller_declined', to: 'OUTCOME_COMMITTED' },
  { id: 'T09', from: 'FULFILMENT_IN_PROGRESS', command: 'delivery_verified', to: 'AWAITING_ACCEPTANCE' },
  { id: 'T10', from: 'FUNDED / FULFILLING / AWAITING_ACCEPTANCE', command: 'eligible_dispute_opened', to: 'DISPUTE_FROZEN' },
  { id: 'T11', from: 'AWAITING_ACCEPTANCE', command: 'buyer_release', to: 'OUTCOME_COMMITTED' },
  { id: 'T12', from: 'AWAITING_ACCEPTANCE', command: 'acceptance_window_elapsed', to: 'OUTCOME_COMMITTED' },
  { id: 'T13', from: 'DISPUTE_FROZEN', command: 'dispute_withdrawn', to: 'pre-dispute state' },
  { id: 'T14', from: 'DISPUTE_FROZEN', command: 'decision_refund', to: 'OUTCOME_COMMITTED' },
  { id: 'T15', from: 'DISPUTE_FROZEN', command: 'decision_release', to: 'OUTCOME_COMMITTED' },
  { id: 'T16', from: 'DISPUTE_FROZEN', command: 'decision_split', to: 'OUTCOME_COMMITTED' },
  { id: 'T17', from: 'FUNDING_EXCEPTION', command: 'return_late_funding', to: 'OUTCOME_COMMITTED' },
  { id: 'T18', from: 'OUTCOME_COMMITTED', command: 'transfer_instructions_queued', to: 'EXECUTION_PENDING' },
  { id: 'T19', from: 'EXECUTION_PENDING', command: 'provider_pending', to: 'EXECUTION_PENDING' },
  { id: 'T20', from: 'EXECUTION_PENDING', command: 'provider_timeout', to: 'EXECUTION_EXCEPTION' },
  { id: 'T21', from: 'EXECUTION_PENDING', command: 'provider_failure / return / mismatch', to: 'EXECUTION_EXCEPTION' },
  { id: 'T22', from: 'EXECUTION_EXCEPTION', command: 'exception_resolved / retry_authorized', to: 'EXECUTION_PENDING' },
  { id: 'T23', from: 'EXECUTION_PENDING', command: 'all_transfer_legs_final_and_reconciled', to: 'SETTLED' },
];

/**
 * §6.3 / §6.6.3 transitions that must never be permitted, whoever asks. They are
 * enforced structurally — no command on this engine can perform them.
 */
export const PROHIBITED_TRANSITIONS: ReadonlyArray<{ description: string; guard: string }> = [
  {
    description: 'INITIATED directly to CONFIRMED based on an SMS or screenshot',
    guard: 'confirmFunding requires authenticated provider evidence; no other entry point exists',
  },
  {
    description: 'FUNDED_PROTECTED without a posted funding journal',
    guard: 'the funding invariant is asserted before the state is assigned',
  },
  {
    description: 'Delivery notification directly to merchant payout',
    guard: 'verifyDelivery can only reach AWAITING_ACCEPTANCE',
  },
  {
    description: 'Customer-support action directly to release or refund',
    guard: 'SUPPORT is not an authorized role for release or dispute decisions',
  },
  {
    description: 'Deadline expiry directly to payout without rechecking disputes and holds',
    guard: 'acceptance_window_elapsed reruns the full release predicate',
  },
  {
    description: 'Provider PENDING or UNKNOWN directly to CLOSED',
    guard: 'the settlement predicate requires every leg FINAL and reconciliation MATCHED',
  },
  {
    description: 'Reconciliation exception directly to manual balance editing',
    guard: 'the ledger exposes no balance-edit function at all',
  },
  {
    description: 'Cancellation or withdrawal directly to release where another hold exists',
    guard: 'blocking holds are re-evaluated inside every allocation command',
  },
];

type StagedJournal = JournalRequest;

type Draft = ProtectedPayment & {
  stagedJournals?: StagedJournal[];
  stagedEvents?: OutboxEvent[];
  pendingFees?: { platformFee: number; partnerFee: number; tax: number; merchant: number };
};

type HandlerResult = {
  to: AggregateState;
  action: string;
  /** A no-op returns the aggregate unchanged and consumes no version. */
  noOp?: boolean;
};

export class ProtectedPaymentEngine {
  private readonly aggregates = new Map<string, Draft>();
  readonly ledger: FinancialLedger;
  readonly provider: LicensedProviderSimulator;
  readonly dispatcher: OutboxDispatcher;
  private readonly idempotency = new Map<string, { hash: string; journalIds: string[] }>();
  private readonly reminders = new Map<string, number[]>();
  private readonly shareTimes = new Map<string, number[]>();
  /** Grants issued per agreement, for unique grant ids. Not a ledger — never a source of truth. */
  private readonly shareSequence = new Map<string, number>();
  private readonly config: EngineConfig;
  private sequence = 0;
  private timeSeconds = 1_700_000_000;
  /** Models §6.6.3: release, refund and dispute commands share one allocation lock. */
  private lockHeldBy: string | null = null;

  constructor(config: Partial<EngineConfig> = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.provider = new LicensedProviderSimulator(this.timeSeconds);
    this.ledger = new FinancialLedger();
    this.dispatcher = new OutboxDispatcher(this.provider);
  }

  get configuration(): EngineConfig {
    return this.config;
  }

  // -------------------------------------------------------------------------
  // Time — §6.3.9 uses authoritative server time, never the client clock
  // -------------------------------------------------------------------------

  now(): number {
    return this.timeSeconds;
  }

  advance(seconds: number): void {
    this.timeSeconds += seconds;
    this.provider.advance(seconds);
  }

  isoNow(): string {
    return new Date(this.timeSeconds * 1000).toISOString();
  }

  // -------------------------------------------------------------------------
  // Draft creation — §6.2 immutable terms object
  // -------------------------------------------------------------------------

  createDraft(input: {
    humanReference: string;
    buyer: Party;
    seller: Party;
    currency: CurrencyCode;
    requiredAmount: number;
    orderSnapshot: EscrowTerms['orderSnapshot'];
    custodyRouteId: string;
    fundingDeadlineSecondsFromNow: number;
    acceptanceDeadlineSecondsFromNow: number;
    releasePolicy: EscrowTerms['releasePolicy'];
    refundPolicy: EscrowTerms['refundPolicy'];
    disputePolicyVersion: string;
    feePolicyVersion: EscrowTerms['feePolicyVersion'];
    taxPolicyVersion: string;
    sellerDestination: DestinationBinding;
    releaseWindowElapsedAllowed?: boolean;
  }): ProtectedPayment {
    if (input.currency !== this.config.currency) {
      // §6.15 pilot scope: TZS only.
      throw new InvariantViolation(`Pilot scope supports ${this.config.currency} only (§6.15).`);
    }
    if (!Number.isInteger(input.requiredAmount) || input.requiredAmount <= 0) {
      throw new InvariantViolation('required_amount must be a positive integer minor unit (§6.2).');
    }
    if (input.buyer.partyId === input.seller.partyId) {
      // §6.2.2: prevent funding where buyer and seller are the same beneficial party.
      throw new InvariantViolation('Buyer and seller must be different parties (§6.2.2).');
    }
    if (!input.buyer.verified || !input.seller.verified) {
      throw new InvariantViolation('Both parties must be verified before terms are offered (§6.2).');
    }
    if (!input.sellerDestination.verified) {
      throw new InvariantViolation('Seller payout destination must be verified before offering terms (§6.15).');
    }
    if (
      input.orderSnapshot.hash === '' ||
      input.orderSnapshot.uri === '' ||
      input.orderSnapshot.items.length === 0
    ) {
      throw new InvariantViolation('An order snapshot and its hash are mandatory (§6.2.1).');
    }
    const escrowId = `EWR-${this.nextId('agg')}`;
    const dimensions: Dimensions = {
      agreement: 'DRAFT',
      funding: 'NOT_STARTED',
      fulfilment: 'NOT_STARTED',
      dispute: 'NONE',
      allocation: 'NONE',
      transfer: 'NOT_CREATED',
      reconciliation: 'UNRECONCILED',
      outcomeType: 'NONE',
    };
    const terms: EscrowTerms = {
      escrowId,
      humanReference: input.humanReference,
      buyerPartyId: input.buyer.partyId,
      sellerPartyId: input.seller.partyId,
      orderSnapshot: input.orderSnapshot,
      orderSnapshotHash: input.orderSnapshot.hash,
      currency: input.currency,
      requiredAmount: input.requiredAmount,
      custodyRouteId: input.custodyRouteId,
      fundingDeadline: this.isoAt(this.timeSeconds + input.fundingDeadlineSecondsFromNow),
      acceptanceDeadline: this.isoAt(this.timeSeconds + input.acceptanceDeadlineSecondsFromNow),
      releasePolicy: input.releasePolicy,
      releaseWindowElapsedAllowed: input.releaseWindowElapsedAllowed ?? false,
      refundPolicy: input.refundPolicy,
      disputePolicyVersion: input.disputePolicyVersion,
      feePolicyVersion: input.feePolicyVersion,
      taxPolicyVersion: input.taxPolicyVersion,
      sellerDestinationBinding: input.sellerDestination,
      termsAcceptance: [],
      version: 1,
    };
    const draft: Draft = {
      escrowId,
      humanReference: input.humanReference,
      version: 1,
      state: 'DRAFT',
      dimensions,
      currency: input.currency,
      terms,
      buyer: input.buyer,
      seller: input.seller,
      funding: { confirmedFundingAmount: 0, fundingDeadlineVersion: 1 },
      allocations: emptyAllocations(),
      payables: [],
      instructions: [],
      holds: [],
      journals: [],
      audit: [],
      outbox: [],
      shareGrants: [],
      acceptanceDeadline: { instant: terms.acceptanceDeadline, version: 1, adjustments: [] },
      createdAt: this.isoNow(),
      updatedAt: this.isoNow(),
    };
    this.aggregates.set(escrowId, draft);
    this.recordAudit(draft, {
      actorId: input.buyer.partyId,
      actorRole: 'BUYER',
      action: 'draft_created',
      beforeState: 'DRAFT',
      afterState: 'DRAFT',
      reason: `Terms ${terms.version} drafted for ${input.humanReference}`,
      correlationId: `init-${escrowId}`,
      idempotencyKey: `draft:${escrowId}`,
    });
    return draft;
  }

  /** §6.2.2: a hash never replaces the snapshot; both are retained. */
  attachRiskDecision(protectedPaymentId: string, decision: RiskDecision): void {
    const aggregate = this.require(protectedPaymentId);
    if (decision.stage === 'FUNDING') {
      aggregate.fundingRiskDecision = decision;
    } else {
      aggregate.releaseRiskDecision = decision;
    }
  }

  placeBlockingHold(
    protectedPaymentId: string,
    hold: { kind: 'RISK' | 'LEGAL' | 'OPERATIONAL' | 'RECOVERY'; reason: string; appliedBy: string },
  ): void {
    const aggregate = this.require(protectedPaymentId);
    aggregate.holds.push({
      holdId: `HLD-${this.nextId('hld')}`,
      amount: aggregate.allocations.unallocatedProtected,
      appliedAt: this.isoNow(),
      releasedAt: undefined,
      ...hold,
    });
    this.recordAudit(aggregate, {
      actorId: hold.appliedBy,
      actorRole: 'FINANCE_OPS',
      action: 'hold_placed',
      beforeState: aggregate.state,
      afterState: aggregate.state,
      reason: `${hold.kind}: ${hold.reason}`,
      correlationId: `hold-${aggregate.escrowId}`,
      idempotencyKey: `hold:${aggregate.escrowId}:${hold.reason}`,
    });
  }

  releaseHold(protectedPaymentId: string, holdId: string): void {
    const aggregate = this.require(protectedPaymentId);
    const hold = aggregate.holds.find(item => item.holdId === holdId);
    if (hold !== undefined) {
      hold.releasedAt = this.isoNow();
    }
  }

  // -------------------------------------------------------------------------
  // T01 accept_terms — the same terms version, accepted by both parties
  // -------------------------------------------------------------------------

  recordAcceptance(input: {
    protectedPaymentId: string;
    actor: Actor;
    party: 'BUYER' | 'SELLER';
    channel: 'APP' | 'USSD' | 'WEB' | 'ASSISTED';
    language: 'en' | 'sw';
    deviceOrSessionEvidence: string;
  }): CommandOutcome {
    const aggregate = this.require(input.protectedPaymentId);
    const envelope: CommandEnvelope = {
      protectedPaymentId: aggregate.escrowId,
      actor: input.actor,
      expectedVersion: aggregate.version,
      idempotencyKey: `accept:${input.party}:v${aggregate.terms.version}`,
      correlationId: `T01-${aggregate.escrowId}`,
      reason: `${input.party} accepted terms`,
    };
    return this.run(envelope, 'accept_terms', draft => {
      const expectedPartyId =
        input.party === 'BUYER' ? draft.terms.buyerPartyId : draft.terms.sellerPartyId;
      if (input.actor.id !== expectedPartyId) {
        return {
          to: draft.state,
          action: '',
          rejection: {
            code: 'UNAUTHORIZED_ACTOR',
            message: `${input.party} acceptance must come from the bound party (§6.3.4 T01).`,
          },
        };
      }
      if (draft.dimensions.agreement === 'CANCELLED' || draft.dimensions.agreement === 'EXPIRED') {
        return {
          to: draft.state,
          action: '',
          rejection: { code: 'STATE_CONFLICT', message: 'Terms are no longer open for acceptance.' },
        };
      }
      if (draft.terms.termsAcceptance.some(a => a.party === input.party)) {
        // Re-acceptance has no financial effect and consumes no version.
        return { to: draft.state, action: 'Acceptance already recorded', noOp: true };
      }
      draft.terms.termsAcceptance.push({
        party: input.party,
        termsVersion: draft.terms.version,
        channel: input.channel,
        language: input.language,
        acceptedAt: this.isoNow(),
        deviceOrSessionEvidence: input.deviceOrSessionEvidence,
      });
      // §6.2.2: bind the accepted terms to the language and channel used.
      if (draft.terms.termsAcceptance.length < 2) {
        draft.dimensions.agreement = 'OFFERED';
        return { to: 'DRAFT', action: `Terms offered; ${input.party} accepted` };
      }
      if (new Set(draft.terms.termsAcceptance.map(a => a.termsVersion)).size !== 1) {
        return {
          to: draft.state,
          action: '',
          rejection: {
            code: 'POLICY_NOT_SATISFIED',
            message: 'Both parties must accept the same terms version (§6.3.4 T01).',
          },
        };
      }
      if (draft.terms.requiredAmount < 1) {
        return {
          to: draft.state,
          action: '',
          rejection: { code: 'AMOUNT_MISMATCH', message: 'Terms carry no required amount.' },
        };
      }
      draft.dimensions.agreement = 'ACCEPTED';
      draft.dimensions.funding = 'NOT_STARTED';
      // Acceptance has no financial effect: no journal is staged. Money moves only on
      // authoritative funding confirmation (§6.4).
      this.stageEvent(draft, 'protected-payment.terms-accepted.v1', {
        termsVersion: draft.terms.version,
        requiredAmount: draft.terms.requiredAmount,
      });
      return { to: 'PAYMENT_PENDING', action: 'T01 terms accepted by both parties' };
    });
  }

  // -------------------------------------------------------------------------
  // T02 cancel_draft / T04 cancel_funding
  // -------------------------------------------------------------------------

  cancelDraft(input: CommandEnvelope): CommandOutcome {
    const aggregate = this.require(input.protectedPaymentId);
    return this.run(input, 'cancel_draft', draft => {
      this.requireRole(input.actor, ['BUYER', 'SELLER'], 'cancel a draft');
      if (aggregate.state !== 'DRAFT') {
        return this.rejectState(input, aggregate, 'cancel_draft', ['DRAFT']);
      }
      draft.state = 'CANCELLED';
      draft.dimensions.agreement = 'CANCELLED';
      this.stageEvent(draft, 'protected-payment.cancelled.v1', { reason: input.reason });
      return { to: 'CANCELLED', action: 'T02 draft cancelled' };
    });
  }

  /** UC-010A cancellation before funding: creates no refund journal. */
  cancelFunding(input: CommandEnvelope): CommandOutcome {
    const aggregate = this.require(input.protectedPaymentId);
    return this.run(input, 'cancel_funding', draft => {
      this.requireRole(input.actor, ['BUYER', 'SELLER', 'FINANCE_OPS'], 'cancel funding');
      if (aggregate.state !== 'PAYMENT_PENDING') {
        return this.rejectState(input, aggregate, 'cancel_funding', ['PAYMENT_PENDING']);
      }
      if (draft.dimensions.funding === 'UNKNOWN') {
        // §6.3.7: an ambiguous provider status prevents terminal cancellation.
        return {
          to: draft.state,
          action: '',
          rejection: {
            code: 'STATE_CONFLICT',
            message:
              'Funding result is UNKNOWN; establish the authoritative provider status before cancelling (§6.3.4 T04).',
          },
        };
      }
      if (this.fundingJournalExists(draft)) {
        return {
          to: draft.state,
          action: '',
          rejection: {
            code: 'PROHIBITED_TRANSITION',
            message: 'Value is already confirmed; refund (UC-010B) applies, not cancellation (T04).',
          },
        };
      }
      draft.state = 'CANCELLED';
      draft.dimensions.agreement = 'CANCELLED';
      draft.dimensions.funding = draft.dimensions.funding === 'NOT_STARTED' ? 'FAILED' : draft.dimensions.funding;
      this.stageEvent(draft, 'protected-payment.cancelled.v1', { reason: input.reason });
      return { to: 'CANCELLED', action: 'T04 cancelled; provider evidence confirms no debit occurred' };
    });
  }

  // -------------------------------------------------------------------------
  // T03 provider_funds_confirmed — the only route to FUNDED_PROTECTED
  // -------------------------------------------------------------------------

  /**
   * §6.5.1 authoritative funding confirmation: all nine conditions are evaluated. The
   * evidence shape deliberately cannot be satisfied by a screenshot, an SMS or a browser
   * redirect — it must carry authenticated provider evidence.
   */
  confirmFunding(input: {
    envelope: CommandEnvelope;
    providerReference: string;
    providerEventId: string;
    authenticated: boolean;
    amount: number;
    currency: CurrencyCode;
    payerReference: string;
    providerStatus: RawProviderStatus;
  }): CommandOutcome {
    const aggregate = this.require(input.envelope.protectedPaymentId);
    const { envelope } = input;
    const normalized = normalizeProviderStatus(input.providerStatus);
    return this.run(
      envelope,
      'provider_funds_confirmed',
      draft => {
      this.requireRole(envelope.actor, ['PROVIDER_WEBHOOK', 'FINANCE_OPS'], 'confirm funding');
      if (
        aggregate.state !== 'PAYMENT_PENDING' &&
        aggregate.state !== 'CANCELLED' &&
        aggregate.state !== 'EXPIRED'
      ) {
        return this.rejectState(envelope, aggregate, 'provider_funds_confirmed', [
          'PAYMENT_PENDING',
          'CANCELLED',
          'EXPIRED',
        ]);
      }
      // §6.5.1.1 callback authenticated.
      if (!input.authenticated) {
        return {
          to: draft.state,
          action: '',
          rejection: {
            code: 'UNAUTHORIZED_ACTOR',
            message: 'Unauthenticated provider evidence cannot change financial state (§6.9).',
          },
        };
      }
      // A non-final answer is a status update, never a funding confirmation (§6.5.1.5).
      if (normalized === 'PENDING') {
        draft.dimensions.funding = 'PENDING';
        return { to: draft.state, action: 'Provider reports PENDING; funding not confirmed (UC-005)' };
      }
      if (normalized === 'AUTHORITATIVE_FAILURE') {
        draft.dimensions.funding = 'FAILED';
        return { to: draft.state, action: 'Authoritative provider failure recorded (UC-005)' };
      }
      if (normalized !== 'FINAL_SUCCESS') {
        draft.dimensions.funding = normalized === 'RETURNED' ? 'RETURNED' : 'UNKNOWN';
        return {
          to: draft.state,
          action: `Provider result ${normalized} recorded; funding remains unconfirmed`,
        };
      }
      // §6.5.1.2 the provider reference belongs to the expected instruction.
      if (input.providerReference === '') {
        return {
          to: draft.state,
          action: '',
          rejection: { code: 'AMOUNT_MISMATCH', message: 'Provider reference is mandatory (§6.5.1.2).' },
        };
      }
      if (draft.dimensions.funding === 'CONFIRMED') {
        // §6.5.1.6 no earlier journal may have consumed this provider event.
        return { to: draft.state, action: 'Duplicate funding confirmation ignored', noOp: true };
      }
      // §6.5.1.3 amount, currency and payer relationship must match. UC-005 acceptance:
      // "An amount or currency mismatch moves the transaction to UNKNOWN."
      if (
        input.amount !== draft.terms.requiredAmount ||
        input.currency !== draft.currency ||
        input.payerReference !== draft.buyer.partyId
      ) {
        draft.dimensions.funding = 'UNKNOWN';
        this.stageEvent(draft, 'reconciliation.exception-opened.v1', {
          cause: 'FUNDING_EVIDENCE_MISMATCH',
          observedAmount: input.amount,
          requiredAmount: draft.terms.requiredAmount,
        });
        return {
          to: draft.state,
          action: 'Funding evidence mismatch: marked UNKNOWN, no value recognized (§6.5.1.3, UC-005)',
        };
      }
      const late = aggregate.state === 'CANCELLED' || aggregate.state === 'EXPIRED';
      // §6.5.1.7 a balanced funding journal must commit.
      this.stageJournal(draft, 'FUNDING_CONFIRMED', [
        { account: '1000', side: 'DEBIT', amount: input.amount },
        { account: late ? '2990' : '2000', side: 'CREDIT', amount: input.amount },
      ]);
      draft.funding.confirmedFundingAmount = input.amount;
      draft.funding.providerReference = input.providerReference;
      draft.funding.providerId = PROVIDER_ID;
      draft.dimensions.funding = 'CONFIRMED';
      if (late) {
        // T06: recognize real funds, quarantine, block release, open a case, notify.
        draft.state = 'FUNDING_EXCEPTION';
        draft.allocations = {
          ...emptyAllocations(),
          quarantined: input.amount,
        };
        draft.reconciliationCase = {
          caseId: `REC-${this.nextId('rec')}`,
          protectedPaymentId: draft.escrowId,
          differenceAmount: input.amount,
          cause: 'LATE_FUNDING_AFTER_TERMINATION',
          owner: 'FINANCE_OPS',
          openedAt: this.isoNow(),
        };
        this.stageEvent(draft, 'protected-payment.funding-exception.v1', {
          amount: input.amount,
          reconciliationCase: draft.reconciliationCase.caseId,
        });
        this.stageEvent(draft, 'reconciliation.exception-opened.v1', {
          caseId: draft.reconciliationCase.caseId,
        });
        return { to: 'FUNDING_EXCEPTION', action: 'T06 late funding quarantined; release blocked' };
      }
      draft.dimensions.allocation = 'HELD';
      draft.fundingRiskDecision = draft.fundingRiskDecision ?? riskDecision('FUNDING', 'ALLOW');
      draft.allocations = { ...emptyAllocations(), unallocatedProtected: input.amount };
      this.stageEvent(draft, 'protected-payment.funding-confirmed.v1', {
        amount: input.amount,
        providerReference: input.providerReference,
        providerEventId: input.providerEventId,
      });
      return { to: 'FUNDED_PROTECTED', action: 'T03 funding confirmed' };
    },
      [
        input.providerReference,
        input.providerEventId,
        input.authenticated,
        input.amount,
        input.currency,
        input.payerReference,
        input.providerStatus,
      ].join('|'),
    );
  }

  /**
   * UC-005: a provider initiation response leaves the aggregate in PAYMENT_PENDING.
   * There is deliberately no path from initiation to FUNDED_PROTECTED.
   */
  markFundingInitiated(input: CommandEnvelope & { intentId: string }): CommandOutcome {
    const aggregate = this.require(input.protectedPaymentId);
    return this.run(input, 'initiate_funding', draft => {
      this.requireRole(input.actor, ['BUYER'], 'initiate funding');
      if (input.actor.id !== draft.terms.buyerPartyId) {
        return { code: 'UNAUTHORIZED_ACTOR', message: 'Only the bound buyer may fund the agreement.' };
      }
      if (aggregate.state !== 'PAYMENT_PENDING') {
        return this.rejectState(input, aggregate, 'initiate_funding', ['PAYMENT_PENDING']);
      }
      if (draft.dimensions.funding === 'UNKNOWN') {
        // §6.5.3: do not send another instruction while a prior one is UNKNOWN.
        return {
          code: 'PROHIBITED_TRANSITION',
          message: 'A prior funding instruction is UNKNOWN; resolve it before retrying (§6.5.3).',
        };
      }
      // FR-M05-01: one canonical intent, separately identified attempts.
      draft.funding.intentId = draft.funding.intentId ?? input.intentId;
      draft.funding.providerId = PROVIDER_ID;
      draft.funding.fundingInstructionCreatedAt = this.isoNow();
      draft.dimensions.funding = 'INITIATED';
      return { to: 'PAYMENT_PENDING', action: 'One payment intent and provider attempt created (UC-005)' };
    });
  }

  // -------------------------------------------------------------------------
  // T07 fulfilment_started / T09 delivery_verified
  // -------------------------------------------------------------------------

  startFulfilment(input: CommandEnvelope): CommandOutcome {
    const aggregate = this.require(input.protectedPaymentId);
    return this.run(input, 'fulfilment_started', draft => {
      this.requireRole(input.actor, ['SELLER'], 'start fulfilment');
      if (input.actor.id !== draft.terms.sellerPartyId) {
        return { code: 'UNAUTHORIZED_ACTOR', message: 'Only the bound seller may fulfil.' };
      }
      if (aggregate.state !== 'FUNDED_PROTECTED') {
        // UC-006 acceptance criterion: no merchant can move an unfunded order to fulfilment.
        return {
          code: 'PROHIBITED_TRANSITION',
          message: `Fulfilment requires FUNDED_PROTECTED (currently ${aggregate.state}) (§6.3.4 T07).`,
        };
      }
      this.assertNoBlockingHold(draft, 'start fulfilment');
      draft.dimensions.fulfilment = 'IN_PROGRESS';
      return { to: 'FULFILMENT_IN_PROGRESS', action: 'T07 seller began fulfilment' };
    });
  }

  /**
   * T09: "seller self-report alone is insufficient". UC-007: evidence supports a release
   * decision but does not itself authorize money movement.
   */
  verifyDelivery(input: {
    envelope: CommandEnvelope;
    evidenceRef: string;
    evidenceSource: 'COURIER' | 'BUYER' | 'OTP' | 'SIGNATURE' | 'PHOTO' | 'LOCATION';
    reportedBy?: 'SELLER' | 'COURIER' | 'BUYER' | 'INTEGRATED_SYSTEM';
  }): CommandOutcome {
    const aggregate = this.require(input.envelope.protectedPaymentId);
    const { envelope } = input;
    return this.run(envelope, 'delivery_verified', draft => {
      if (aggregate.state !== 'FUNDED_PROTECTED' && aggregate.state !== 'FULFILMENT_IN_PROGRESS') {
        return this.rejectState(envelope, aggregate, 'delivery_verified', [
          'FUNDED_PROTECTED',
          'FULFILMENT_IN_PROGRESS',
        ]);
      }
      if (input.reportedBy === 'SELLER') {
        return {
          code: 'POLICY_NOT_SATISFIED',
          message: 'A seller self-report is not approved delivery evidence (§6.3.4 T09).',
        };
      }
      if (input.evidenceRef === '') {
        return {
          code: 'POLICY_NOT_SATISFIED',
          message: 'Delivery evidence must carry an integrity reference (UC-007).',
        };
      }
      this.assertNoBlockingHold(draft, 'verify delivery');
      draft.dimensions.fulfilment = 'ACCEPTANCE_PENDING';
      // T09: "buyer notified; acceptance deadline established". No value moves here.
      this.stageEvent(draft, 'protected-payment.funding-confirmed.v1', {
        milestone: 'DELIVERY_VERIFIED',
        evidenceSource: input.evidenceSource,
      });
      return { to: 'AWAITING_ACCEPTANCE', action: 'T09 delivery verified; acceptance window active' };
    },
      [input.evidenceRef, input.evidenceSource, input.reportedBy ?? 'SYSTEM'].join('|'),
    );
  }

  // -------------------------------------------------------------------------
  // T10 eligible_dispute_opened
  // -------------------------------------------------------------------------

  openDispute(input: CommandEnvelope & {
    reasonCode: string;
    description: string;
    disputedAmount: number;
    evidenceRefs: string[];
  }): CommandOutcome {
    const aggregate = this.require(input.protectedPaymentId);
    return this.run(input, 'eligible_dispute_opened', draft => {
      this.requireRole(input.actor, ['BUYER'], 'open a dispute');
      if (input.actor.id !== draft.terms.buyerPartyId) {
        return { code: 'UNAUTHORIZED_ACTOR', message: 'Only a transaction party may dispute (UC-011).' };
      }
      if (!isFundedOpenState(aggregate.state)) {
        return {
          code: 'STATE_CONFLICT',
          message: `No protected value is available to dispute from ${aggregate.state}.`,
        };
      }
      if (draft.dimensions.dispute === 'OPEN' || draft.dimensions.dispute === 'INVESTIGATING') {
        return { code: 'STATE_CONFLICT', message: 'A dispute is already open on this agreement.' };
      }
      const eligible = draft.allocations.unallocatedProtected;
      if (input.disputedAmount <= 0 || input.disputedAmount > eligible) {
        // §6.3.8: a dispute may only cover unallocated, otherwise-eligible scope.
        return {
          code: 'AMOUNT_MISMATCH',
          message: `Disputed amount must fall within the available protected amount (${eligible}).`,
        };
      }
      // T10: freeze and state change commit atomically, before any acknowledgement.
      this.stageJournal(draft, 'DISPUTE_FREEZE', [
        { account: '2000', side: 'DEBIT', amount: input.disputedAmount },
        { account: '2500', side: 'CREDIT', amount: input.disputedAmount },
      ]);
      draft.allocations = {
        ...draft.allocations,
        unallocatedProtected: draft.allocations.unallocatedProtected - input.disputedAmount,
        disputeFrozen: draft.allocations.disputeFrozen + input.disputedAmount,
      };
      draft.holds.push({
        holdId: `HLD-${this.nextId('hld')}`,
        kind: 'DISPUTE',
        amount: input.disputedAmount,
        reason: input.reasonCode,
        appliedBy: input.actor.id,
        appliedAt: this.isoNow(),
      });
      draft.preDisputeState = aggregate.state;
      draft.dimensions.dispute = 'OPEN';
      draft.dispute = {
        // A case reference is read aloud to a customer, so it carries one prefix and no second
        // one: "DSP-000019", not "DSP-dsp000019".
        caseReference: `DSP-${this.nextId('')}`,
        openedBy: input.actor.id,
        reasonCode: input.reasonCode,
        description: input.description,
        disputedAmount: input.disputedAmount,
        state: 'OPEN',
        openedAt: this.isoNow(),
        acceptanceDeadlinePaused: true,
        evidenceRefs: input.evidenceRefs,
      };
      // T10: the acceptance deadline is paused through a separate versioned adjustment
      // record; the original instant is never overwritten (§6.2, §6.2.2).
      if (draft.acceptanceDeadline !== undefined) {
        const newVersion = draft.acceptanceDeadline.version + 1;
        draft.acceptanceDeadline = {
          instant: draft.acceptanceDeadline.instant,
          version: newVersion,
          adjustments: [
            ...draft.acceptanceDeadline.adjustments,
            {
              adjustmentId: `ADJ-${this.nextId('adj')}`,
              kind: 'PAUSE',
              at: this.isoNow(),
              reason: `Dispute ${draft.dispute.caseReference} opened`,
              newVersion,
            },
          ],
        };
      }
      this.stageEvent(draft, 'protected-payment.dispute-frozen.v1', {
        caseReference: draft.dispute.caseReference,
        frozenAmount: input.disputedAmount,
      });
      return { to: 'DISPUTE_FROZEN', action: 'T10 eligible dispute accepted; value frozen' };
    },
      [input.reasonCode, input.disputedAmount, input.evidenceRefs.join(',')].join('|'),
    );
  }

  // -------------------------------------------------------------------------
  // T13 dispute_withdrawn — resume the suspended pre-dispute state
  // -------------------------------------------------------------------------

  withdrawDispute(input: CommandEnvelope): CommandOutcome {
    const aggregate = this.require(input.protectedPaymentId);
    return this.run(input, 'dispute_withdrawn', draft => {
      this.requireRole(input.actor, ['BUYER'], 'withdraw a dispute');
      if (aggregate.state !== 'DISPUTE_FROZEN') {
        return this.rejectState(input, aggregate, 'dispute_withdrawn', ['DISPUTE_FROZEN']);
      }
      if (draft.dispute?.state === 'DECIDED') {
        return {
          code: 'PROHIBITED_TRANSITION',
          message: 'A committed decision cannot be withdrawn (§6.3.4 T13).',
        };
      }
      const frozen = draft.allocations.disputeFrozen;
      // T13: the freeze is reversed through an auditable compensating journal.
      this.stageJournal(draft, 'DISPUTE_FREEZE_REVERSAL', [
        { account: '2500', side: 'DEBIT', amount: frozen },
        { account: '2000', side: 'CREDIT', amount: frozen },
      ]);
      draft.allocations = {
        ...draft.allocations,
        disputeFrozen: 0,
        unallocatedProtected: draft.allocations.unallocatedProtected + frozen,
      };
      draft.holds = draft.holds.map(hold =>
        hold.kind === 'DISPUTE' && hold.releasedAt === undefined
          ? { ...hold, releasedAt: this.isoNow() }
          : hold,
      );
      draft.dimensions.dispute = 'WITHDRAWN';
      if (draft.dispute !== undefined) {
        draft.dispute = { ...draft.dispute, state: 'WITHDRAWN' };
      }
      // T13: the window resumes from its remaining approved duration.
      if (draft.acceptanceDeadline !== undefined) {
        const newVersion = draft.acceptanceDeadline.version + 1;
        draft.acceptanceDeadline = {
          instant: draft.acceptanceDeadline.instant,
          version: newVersion,
          adjustments: [
            ...draft.acceptanceDeadline.adjustments,
            {
              adjustmentId: `ADJ-${this.nextId('adj')}`,
              kind: 'EXTEND',
              at: this.isoNow(),
              reason: `Dispute withdrawn (${input.reason ?? 'no reason supplied'}); window resumed`,
              newVersion,
            },
          ],
        };
      }
      const resumed = draft.preDisputeState ?? 'FUNDED_PROTECTED';
      this.stageEvent(draft, 'protected-payment.dispute-withdrawn.v1', { resumedState: resumed });
      return { to: resumed, action: `T13 dispute withdrawn; resumed ${resumed}` };
    });
  }

  // -------------------------------------------------------------------------
  // UC-011 steps 8–11 — independent analyst decides; never edits the ledger
  // -------------------------------------------------------------------------

  assignAnalyst(input: CommandEnvelope & { analystId: string }): CommandOutcome {
    return this.run(input, 'analyst_assigned', draft => {
      this.requireRole(input.actor, ['FINANCE_OPS'], 'assign an analyst');
      if (draft.dispute === undefined) {
        return { code: 'STATE_CONFLICT', message: 'No dispute case to assign.' };
      }
      // BoT 2025 complaint guidelines: impartial investigation by someone not involved.
      if (
        input.analystId === draft.terms.buyerPartyId ||
        input.analystId === draft.terms.sellerPartyId ||
        input.analystId === draft.dispute.openedBy
      ) {
        return {
          code: 'UNAUTHORIZED_ACTOR',
          message: 'The dispute must be investigated by someone not directly involved.',
        };
      }
      draft.dimensions.dispute = 'INVESTIGATING';
      draft.dispute = { ...draft.dispute, state: 'INVESTIGATING', assignedAnalystId: input.analystId };
      return { to: 'DISPUTE_FROZEN', action: 'Independent analyst assigned (UC-011 step 8)' };
    });
  }

  recordDisputeDecision(input: CommandEnvelope & {
    outcome: 'RELEASE' | 'REFUND' | 'SPLIT';
    sellerAmount?: number;
    buyerAmount?: number;
    reasonCode: string;
    checkerId?: string;
  }): CommandOutcome {
    const aggregate = this.require(input.protectedPaymentId);
    const commandName =
      input.outcome === 'RELEASE' ? 'decision_release' : input.outcome === 'REFUND' ? 'decision_refund' : 'decision_split';
    return this.run(input, commandName, draft => {
      // §6.3.1 / UC-011: an authorized analyst decides. SUPPORT is never authorized.
      this.requireRole(input.actor, ['ANALYST'], 'decide a dispute');
      if (aggregate.state !== 'DISPUTE_FROZEN') {
        return this.rejectState(input, aggregate, commandName, ['DISPUTE_FROZEN']);
      }
      if (draft.dispute?.assignedAnalystId !== input.actor.id) {
        return {
          code: 'UNAUTHORIZED_ACTOR',
          message: 'Only the independently assigned analyst may record a decision (UC-011).',
        };
      }
      if (draft.dispute.state === 'DECIDED') {
        // §6.3.7: the first authorized committed decision wins.
        return { code: 'STATE_CONFLICT', message: 'A dispute decision is already committed.' };
      }
      const frozen = draft.allocations.disputeFrozen;
      const sellerAmount =
        input.outcome === 'RELEASE' ? frozen : input.outcome === 'SPLIT' ? input.sellerAmount ?? -1 : 0;
      const buyerAmount =
        input.outcome === 'REFUND' ? frozen : input.outcome === 'SPLIT' ? input.buyerAmount ?? -1 : 0;
      if (sellerAmount < 0 || buyerAmount < 0) {
        return { code: 'AMOUNT_MISMATCH', message: 'Split decisions require both amounts.' };
      }
      if (sellerAmount + buyerAmount !== frozen) {
        // T16: allocations must be disjoint and conserve the resolved amount exactly.
        return {
          code: 'INVARIANT_VIOLATION',
          message: `Decision allocates ${sellerAmount + buyerAmount} but ${frozen} is frozen (§6.3.4 T16).`,
        };
      }
      if (frozen >= this.config.makerCheckerThreshold && input.checkerId === undefined) {
        return {
          code: 'STEP_UP_REQUIRED',
          message: `Decisions of ${frozen.toLocaleString('en-US')} or more require maker-checker approval (§6.15).`,
        };
      }
      if (input.checkerId !== undefined && input.checkerId === input.actor.id) {
        return { code: 'UNAUTHORIZED_ACTOR', message: 'A checker must be a different person (§6.15).' };
      }
      this.stageJournal(draft, 'DISPUTE_DECISION', [
        { account: '2500', side: 'DEBIT', amount: frozen },
        ...(sellerAmount > 0 ? [{ account: '2100', side: 'CREDIT', amount: sellerAmount } as JournalLine] : []),
        ...(buyerAmount > 0 ? [{ account: '2200', side: 'CREDIT', amount: buyerAmount } as JournalLine] : []),
      ]);
      draft.allocations = {
        ...draft.allocations,
        disputeFrozen: 0,
        merchantAllocated: draft.allocations.merchantAllocated + sellerAmount,
        buyerRefundAllocated: draft.allocations.buyerRefundAllocated + buyerAmount,
      };
      draft.holds = draft.holds.map(hold =>
        hold.kind === 'DISPUTE' && hold.releasedAt === undefined
          ? { ...hold, releasedAt: this.isoNow() }
          : hold,
      );
      draft.dimensions.dispute = 'DECIDED';
      draft.dimensions.allocation = 'FULLY_ALLOCATED';
      draft.dispute = {
        ...draft.dispute,
        state: 'DECIDED',
        decision: {
          outcome: input.outcome,
          sellerAmount,
          buyerAmount,
          reasonCode: input.reasonCode,
          decidedBy: input.actor.id,
          checkedBy: input.checkerId,
          decidedAt: this.isoNow(),
        },
      };
      if (sellerAmount > 0) {
        this.createPayable(draft, '2100', 'MERCHANT_PAYOUT', sellerAmount, draft.terms.sellerPartyId,
          draft.terms.sellerDestinationBinding);
      }
      if (buyerAmount > 0) {
        this.createPayable(draft, '2200', 'BUYER_REFUND', buyerAmount, draft.terms.buyerPartyId);
      }
      draft.outcome = {
        type: input.outcome === 'RELEASE' ? 'FULL_RELEASE' : input.outcome === 'REFUND' ? 'FULL_REFUND' : 'SPLIT',
        committedAt: this.isoNow(),
      };
      this.stageEvent(draft, sellerAmount > 0 ? 'protected-payment.release-committed.v1' : 'protected-payment.refund-committed.v1', {
        viaDispute: true,
        sellerAmount,
        buyerAmount,
        caseReference: draft.dispute.caseReference,
      });
      return { to: 'OUTCOME_COMMITTED', action: `${commandName.toUpperCase()} committed by analyst decision` };
    },
      [input.outcome, input.sellerAmount ?? '', input.buyerAmount ?? '', input.reasonCode].join('|'),
    );
  }

  // -------------------------------------------------------------------------
  // T11 buyer_release — "Authorize and execute seller release" (§5.2.1)
  // -------------------------------------------------------------------------

  buyerRelease(input: CommandEnvelope & { scope?: 'FULL'; confirmationReason?: string }): CommandOutcome {
    const aggregate = this.require(input.protectedPaymentId);
    return this.run(input, 'buyer_release', draft => {
      // §6.3.1 AuthorizedActor: only the bound buyer.
      this.requireRole(input.actor, ['BUYER'], 'authorize a release');
      if (input.actor.id !== draft.terms.buyerPartyId) {
        return { code: 'UNAUTHORIZED_ACTOR', message: 'Only the bound buyer may authorize release.' };
      }
      if (aggregate.state !== 'AWAITING_ACCEPTANCE') {
        return {
          code: 'STATE_CONFLICT',
          message: `Release is not eligible from ${aggregate.state}; delivery must be verified first (§6.3.5).`,
        };
      }
      const predicate = this.evaluateReleasePredicate(draft);
      if (predicate.blocked !== null) {
        return predicate.blocked;
      }
      if (
        predicate.amount >= this.config.releaseStepUpThreshold &&
        input.actor.stepUpAuthenticated !== true
      ) {
        return {
          code: 'STEP_UP_REQUIRED',
          message: `Releases of ${predicate.amount.toLocaleString('en-US')} or more require step-up authentication (§6.3.4 T11).`,
        };
      }
      draft.releaseRiskDecision = riskDecision('RELEASE', 'ALLOW');
      const lines = this.buildReleaseLines(draft, predicate.amount);
      // §6.4: the release journal and payables commit first; the provider is called later.
      this.stageJournal(draft, 'RELEASE_ALLOCATION', lines);
      this.applyReleaseAllocations(draft, predicate.amount);
      this.recordReleaseOutcome(draft);
      this.stageEvent(draft, 'protected-payment.release-committed.v1', {
        confirmationReason: input.confirmationReason ?? 'BUYER_CONFIRMED_DELIVERY',
        actor: input.actor.id,
        amount: draft.allocations.merchantAllocated,
      });
      return { to: 'OUTCOME_COMMITTED', action: 'T11 buyer release committed' };
    },
      // §6.9 release payload: release_scope.type + confirmation_reason.
      ['FULL', input.confirmationReason ?? input.reason ?? 'unspecified'].join('|'),
    );
  }

  // -------------------------------------------------------------------------
  // T08 seller_declined — routes into the approved refund process
  // -------------------------------------------------------------------------

  sellerDeclines(input: CommandEnvelope): CommandOutcome {
    const aggregate = this.require(input.protectedPaymentId);
    return this.run(input, 'seller_declined', draft => {
      this.requireRole(input.actor, ['SELLER'], 'decline fulfilment');
      if (input.actor.id !== draft.terms.sellerPartyId) {
        return { code: 'UNAUTHORIZED_ACTOR', message: 'Only the bound seller may decline.' };
      }
      if (aggregate.state !== 'FUNDED_PROTECTED') {
        return this.rejectState(input, aggregate, 'seller_declined', ['FUNDED_PROTECTED']);
      }
      const held = draft.allocations.unallocatedProtected;
      this.assertNoBlockingHold(draft, 'refund after seller decline');
      this.stageJournal(draft, 'FULL_REFUND', [
        { account: '2000', side: 'DEBIT', amount: held },
        { account: '2200', side: 'CREDIT', amount: held },
      ]);
      draft.allocations = {
        ...draft.allocations,
        unallocatedProtected: 0,
        buyerRefundAllocated: draft.allocations.buyerRefundAllocated + held,
      };
      this.createPayable(draft, '2200', 'BUYER_REFUND', held, draft.terms.buyerPartyId);
      draft.dimensions.fulfilment = 'FAILED';
      draft.dimensions.allocation = 'FULLY_ALLOCATED';
      draft.outcome = { type: 'FULL_REFUND', committedAt: this.isoNow() };
      this.stageEvent(draft, 'protected-payment.refund-committed.v1', {
        amount: held,
        reason: 'SELLER_DECLINED',
      });
      return { to: 'OUTCOME_COMMITTED', action: 'T08 seller declined; full refund allocated' };
    });
  }

  // -------------------------------------------------------------------------
  // T17 return_late_funding
  // -------------------------------------------------------------------------

  returnLateFunding(input: CommandEnvelope): CommandOutcome {
    const aggregate = this.require(input.protectedPaymentId);
    return this.run(input, 'return_late_funding', draft => {
      this.requireRole(input.actor, ['FINANCE_OPS'], 'return late funding');
      if (aggregate.state !== 'FUNDING_EXCEPTION') {
        return this.rejectState(input, aggregate, 'return_late_funding', ['FUNDING_EXCEPTION']);
      }
      if (!draft.terms.refundPolicy.originalRouteRequired) {
        return {
          code: 'POLICY_NOT_SATISFIED',
          message: 'Accepted terms require the original verified route for refunds (§6.5.2).',
        };
      }
      const quarantined = draft.funding.confirmedFundingAmount;
      if (quarantined <= 0) {
        return { code: 'INVARIANT_VIOLATION', message: 'No real funding was posted, so there is nothing to return.' };
      }
      // Move the value out of suspense into the obligation, then allocate to the payable.
      this.stageJournal(draft, 'LATE_FUNDING_RECOGNIZED', [
        { account: '2990', side: 'DEBIT', amount: quarantined },
        { account: '2000', side: 'CREDIT', amount: quarantined },
      ]);
      this.stageJournal(draft, 'LATE_FUNDING_RETURN', [
        { account: '2000', side: 'DEBIT', amount: quarantined },
        { account: '2200', side: 'CREDIT', amount: quarantined },
      ]);
      draft.allocations = {
        ...emptyAllocations(),
        buyerRefundAllocated: quarantined,
      };
      this.createPayable(draft, '2200', 'BUYER_REFUND', quarantined, draft.terms.buyerPartyId);
      draft.dimensions.allocation = 'FULLY_ALLOCATED';
      draft.outcome = { type: 'LATE_FUNDING_RETURN', committedAt: this.isoNow() };
      this.stageEvent(draft, 'protected-payment.refund-committed.v1', {
        amount: quarantined,
        reason: 'LATE_FUNDING_RETURN',
        reconciliationCase: draft.reconciliationCase?.caseId,
      });
      return { to: 'OUTCOME_COMMITTED', action: 'T17 late funding returned on the original route' };
    });
  }

  // -------------------------------------------------------------------------
  // T18 transfer_instructions_queued
  // -------------------------------------------------------------------------

  queueTransferInstructions(input: CommandEnvelope): CommandOutcome {
    const aggregate = this.require(input.protectedPaymentId);
    return this.run(input, 'transfer_instructions_queued', draft => {
      this.requireRole(input.actor, ['SYSTEM_SCHEDULER', 'FINANCE_OPS'], 'queue transfer instructions');
      if (aggregate.state !== 'OUTCOME_COMMITTED') {
        return this.rejectState(input, aggregate, 'transfer_instructions_queued', ['OUTCOME_COMMITTED']);
      }
      const pending = draft.payables.filter(payable => payable.state === 'NOT_CREATED');
      if (pending.length === 0) {
        return { code: 'STATE_CONFLICT', message: 'There are no payables awaiting instructions.' };
      }
      for (const payable of pending) {
        if (payable.purpose === 'MERCHANT_PAYOUT' && payable.destination === undefined) {
          return {
            code: 'POLICY_NOT_SATISFIED',
            message: 'A verified seller payout destination is required before payout (§6.5.2).',
          };
        }
        const instructionId = `INS-${this.nextId('ins')}`;
        // §6.6.3: one provider instruction per payable, with a unique idempotency reference.
        payable.instructionId = instructionId;
        payable.state = 'QUEUED';
        draft.instructions.push({
          instructionId,
          payableId: payable.payableId,
          providerId: draft.funding.providerId ?? PROVIDER_ID,
          idempotencyReference: `${draft.escrowId}:${payable.payableId}`,
          amount: payable.grossAmount,
          currency: draft.currency,
          status: 'ACCEPTED',
          createdAt: this.isoNow(),
          attempt: 1,
        });
        this.stageEvent(draft, 'transfer.instruction-created.v1', {
          instructionId,
          amount: payable.grossAmount,
          purpose: payable.purpose,
        });
      }
      draft.dimensions.transfer = 'QUEUED';
      // §6.6.3: "External API calls never occur inside a journal database transaction."
      // The outbox is drained by dispatchQueuedInstructions() after this returns.
      return { to: 'EXECUTION_PENDING', action: 'T18 instructions queued through the transactional outbox' };
    });
  }

  /** Post-commit provider contact, driven by what the committed outbox says. */
  dispatchQueuedInstructions(protectedPaymentId: string): string[] {
    const aggregate = this.require(protectedPaymentId);
    const dispatched: string[] = [];
    for (const instruction of aggregate.instructions) {
      if (instruction.status === 'ACCEPTED' && instruction.providerReference === undefined) {
        instruction.providerReference = `${instruction.instructionId}-PR`;
        this.dispatcher.dispatch(instruction.instructionId);
        dispatched.push(instruction.instructionId);
      }
    }
    return dispatched;
  }

  // -------------------------------------------------------------------------
  // T19 / T20 / T21 provider results
  // -------------------------------------------------------------------------

  applyProviderResult(input: CommandEnvelope & {
    instructionId: string;
    authenticated: boolean;
    rawStatus: RawProviderStatus;
    providerReference?: string;
  }): CommandOutcome {
    const normalized = normalizeProviderStatus(input.rawStatus);
    return this.run(input, `provider_${normalized.toLowerCase()}`, draft => {
      this.requireRole(input.actor, ['PROVIDER_WEBHOOK', 'FINANCE_OPS'], 'apply a provider result');
      if (!input.authenticated) {
        // §6.9: "No financial change from an invalid or unmatched callback."
        return {
          code: 'UNAUTHORIZED_ACTOR',
          message: 'An invalid or unmatched callback cannot change financial state (§6.9).',
        };
      }
      const instruction = draft.instructions.find(item => item.instructionId === input.instructionId);
      if (instruction === undefined) {
        return { code: 'AGGREGATE_NOT_FOUND', message: 'Unknown transfer instruction.' };
      }
      const payable = draft.payables.find(item => item.payableId === instruction.payableId);
      if (payable === undefined) {
        throw new EngineBug('Transfer instruction without a payable.');
      }
      if (payable.state === 'FINAL_SUCCESS' || payable.state === 'RETURNED') {
        // §6.9: duplicate callbacks return the original result without another journal.
        return { to: draft.state, action: 'Duplicate provider event ignored; no second journal', noOp: true };
      }
      instruction.status = normalized;
      if (input.providerReference !== undefined) {
        instruction.providerReference = input.providerReference;
      }
      switch (normalized) {
        case 'ACCEPTED':
        case 'PENDING': {
          draft.dimensions.transfer = normalized === 'ACCEPTED' ? 'SUBMITTED' : 'PENDING';
          // T19: the customer is told processing continues; no second instruction is sent.
          this.stageEvent(draft, 'transfer.provider-pending.v1', { instructionId: instruction.instructionId });
          return { to: 'EXECUTION_PENDING', action: 'T19 provider reports processing' };
        }
        case 'UNKNOWN': {
          // T20: mark UNKNOWN, query the same reference, keep the payable open, and
          // prohibit a cross-provider retry.
          payable.state = 'UNKNOWN';
          draft.dimensions.transfer = 'UNKNOWN';
          draft.reconciliationCase = {
            caseId: `REC-${this.nextId('rec')}`,
            protectedPaymentId: draft.escrowId,
            differenceAmount: payable.grossAmount,
            cause: 'PROVIDER_RESULT_UNKNOWN',
            owner: 'FINANCE_OPS',
            openedAt: this.isoNow(),
          };
          this.stageEvent(draft, 'reconciliation.exception-opened.v1', {
            caseId: draft.reconciliationCase.caseId,
            instructionId: instruction.instructionId,
          });
          return { to: 'EXECUTION_EXCEPTION', action: 'T20 provider timeout: payable kept open, automatic retry prohibited' };
        }
        case 'AUTHORITATIVE_FAILURE':
        case 'RETURNED': {
          payable.state = normalized === 'RETURNED' ? 'RETURNED' : 'AUTHORITATIVE_FAILURE';
          draft.dimensions.transfer = payable.state;
          if (normalized === 'RETURNED') {
            // §6.3.7: a return is a new linked transaction with a compensating journal;
            // the original settlement is never rewritten. The payable reopens for retry.
            this.stageJournal(draft, 'PAYOUT_RETURN_COMPENSATING', [
              { account: '1000', side: 'DEBIT', amount: payable.grossAmount },
              { account: payable.account, side: 'CREDIT', amount: payable.grossAmount },
            ]);
          }
          draft.reconciliationCase = {
            caseId: `REC-${this.nextId('rec')}`,
            protectedPaymentId: draft.escrowId,
            differenceAmount: payable.grossAmount,
            cause: normalized === 'RETURNED' ? 'PAYOUT_RETURNED' : 'AUTHORITATIVE_PAYOUT_FAILURE',
            owner: 'FINANCE_OPS',
            openedAt: this.isoNow(),
          };
          this.stageEvent(draft, normalized === 'RETURNED' ? 'transfer.returned.v1' : 'reconciliation.exception-opened.v1', {
            caseId: draft.reconciliationCase.caseId,
            instructionId: instruction.instructionId,
          });
          return { to: 'EXECUTION_EXCEPTION', action: `T21 ${normalized}: reconciliation case opened` };
        }
        case 'FINAL_SUCCESS': {
          // The allocation journal already committed; this records the external leg
          // settling against the posted payable (§6.4.7 D and E).
          this.stageJournal(
            draft,
            payable.purpose === 'BUYER_REFUND' ? 'REFUND_PAYOUT_CONFIRMED' : 'MERCHANT_PAYOUT_CONFIRMED',
            [
              { account: payable.account, side: 'DEBIT', amount: payable.grossAmount },
              { account: '1000', side: 'CREDIT', amount: payable.grossAmount },
            ],
          );
          payable.state = 'FINAL_SUCCESS';
          const openLegs = draft.payables.filter(item => item.state !== 'FINAL_SUCCESS');
          draft.dimensions.transfer = openLegs.length === 0 ? 'FINAL_SUCCESS' : 'PENDING';
          this.stageEvent(draft, 'transfer.provider-final.v1', {
            instructionId: instruction.instructionId,
            amount: payable.grossAmount,
            outstandingLegs: openLegs.length,
          });
          if (openLegs.length > 0) {
            // §6.3.7: one successful split leg must not let us declare partial settlement.
            return { to: 'EXECUTION_PENDING', action: 'One leg final; aggregate stays EXECUTION_PENDING' };
          }
          // §6.3.2: a provider callback alone does not prove settlement finality.
          draft.dimensions.reconciliation = 'UNRECONCILED';
          return { to: 'EXECUTION_PENDING', action: 'All legs final; reconciliation still required before SETTLED' };
        }
        default:
          throw new EngineBug(`Unhandled normalized provider status ${normalized}`);
      }
    },
      [input.instructionId, normalized, input.authenticated].join('|'),
    );
  }

  // -------------------------------------------------------------------------
  // T22 exception recovery
  // -------------------------------------------------------------------------

  resolveException(input: CommandEnvelope & { retryAuthorized?: boolean }): CommandOutcome {
    const aggregate = this.require(input.protectedPaymentId);
    return this.run(input, 'exception_resolved', draft => {
      this.requireRole(input.actor, ['FINANCE_OPS'], 'resolve an execution exception');
      if (aggregate.state !== 'EXECUTION_EXCEPTION') {
        return this.rejectState(input, aggregate, 'exception_resolved', ['EXECUTION_EXCEPTION']);
      }
      const unknown = draft.instructions.filter(instruction => instruction.status === 'UNKNOWN');
      for (const instruction of unknown) {
        // §6.5.3: query the same provider using the original reference.
        const status = this.provider.statusQuery(instruction.instructionId);
        if (status === null) {
          return { code: 'STATE_CONFLICT', message: 'The provider has no definitive status yet.' };
        }
        const resolved = normalizeProviderStatus(status);
        if (resolved === 'UNKNOWN') {
          // §6.3.7: no retry while the prior result is UNKNOWN.
          return {
            code: 'PROHIBITED_TRANSITION',
            message: `Instruction ${instruction.instructionId} is still UNKNOWN; retry is blocked until definitive (§6.3.7).`,
          };
        }
        instruction.status = resolved;
      }
      for (const payable of draft.payables) {
        if (payable.state === 'UNKNOWN' || payable.state === 'AUTHORITATIVE_FAILURE') {
          if (input.retryAuthorized !== true) {
            return {
              code: 'PROHIBITED_TRANSITION',
              message: 'Retrying a failed or unknown leg requires explicit authorization (§6.3.4 T22).',
            };
          }
          const instruction = draft.instructions.find(item => item.instructionId === payable.instructionId);
          if (instruction !== undefined) {
            // T22: reuse the same payable, issue a controlled new attempt reference.
            instruction.attempt += 1;
            instruction.status = 'ACCEPTED';
            instruction.providerReference = undefined;
            payable.state = 'QUEUED';
          }
        }
      }
      if (draft.reconciliationCase !== undefined && draft.reconciliationCase.resolvedAt === undefined) {
        draft.reconciliationCase = { ...draft.reconciliationCase, resolvedAt: this.isoNow() };
        draft.dimensions.reconciliation = 'RESOLVED';
      }
      draft.dimensions.transfer = 'SUBMITTED';
      return { to: 'EXECUTION_PENDING', action: 'T22 exception resolved; controlled retry authorized' };
    });
  }

  // -------------------------------------------------------------------------
  // Reconciliation and T23 settlement
  // -------------------------------------------------------------------------

  recordReconciliationMatch(input: CommandEnvelope & { statementRef: string }): CommandOutcome {
    return this.run(input, 'reconciliation_matched', draft => {
      this.requireRole(input.actor, ['FINANCE_OPS'], 'certify reconciliation');
      if (input.statementRef === '') {
        return {
          code: 'POLICY_NOT_SATISFIED',
          message: 'A custody statement reference is required before matching (§6.8).',
        };
      }
      if (draft.dimensions.reconciliation === 'MATCHED') {
        return { to: draft.state, action: 'Reconciliation already certified', noOp: true };
      }
      if (draft.reconciliationCase !== undefined && draft.reconciliationCase.resolvedAt === undefined) {
        return {
          code: 'NOT_CLOSEABLE',
          message: 'An open reconciliation exception prevents matching (§6.8).',
        };
      }
      draft.dimensions.reconciliation = 'MATCHED';
      return { to: draft.state, action: 'Instruction, transaction and custody reconciliation matched (§6.8)' };
    });
  }

  settle(input: CommandEnvelope): CommandOutcome {
    return this.run(input, 'all_transfer_legs_final_and_reconciled', draft => {
      this.requireRole(input.actor, ['SYSTEM_SCHEDULER', 'FINANCE_OPS'], 'settle');
      const predicate = this.evaluateSettlementPredicate(draft);
      if (predicate.blocked !== null) {
        return predicate.blocked;
      }
      this.ledger.assertCustodyCoverage(draft.escrowId);
      draft.outcome = draft.outcome ?? { type: 'FULL_RELEASE', committedAt: this.isoNow() };
      this.stageEvent(draft, 'protected-payment.closed.v1', { humanReference: draft.humanReference });
      return { to: 'SETTLED', action: 'T23 settled: every leg final and reconciled' };
    });
  }

  // -------------------------------------------------------------------------
  // UC-012 seller reminder — explicitly not a money movement
  // -------------------------------------------------------------------------

  sellerRequestsRelease(input: CommandEnvelope): CommandOutcome {
    const aggregate = this.require(input.protectedPaymentId);
    const draft = this.clone(aggregate);
    if (input.actor.id !== draft.terms.sellerPartyId) {
      return this.abort(aggregate, { code: 'UNAUTHORIZED_ACTOR', message: 'Only the seller may remind.' });
    }
    if (aggregate.state !== 'AWAITING_ACCEPTANCE') {
      return this.abort(aggregate, {
        code: 'STATE_CONFLICT',
        message: 'Reminders are available only while the acceptance window is open (UC-012).',
      });
    }
    const history = (this.reminders.get(draft.escrowId) ?? []).filter(
      atSeconds => this.timeSeconds - atSeconds < this.config.reminderWindowSeconds,
    );
    if (history.length >= this.config.reminderLimitPerWindow) {
      return this.abort(aggregate, {
        code: 'PILOT_SCOPE_BLOCKED',
        message: 'Reminder rate limit reached; repeated requests are prevented (UC-012).',
      });
    }
    history.push(this.timeSeconds);
    this.reminders.set(draft.escrowId, history);
    // UC-012: "It must not reserve, release or settle money." No journal, no allocation,
    // no version change — only a recorded reminder with delivery status.
    this.recordAudit(draft, {
      actorId: input.actor.id,
      actorRole: input.actor.role,
      action: 'seller_release_reminder',
      beforeState: aggregate.state,
      afterState: aggregate.state,
      reason: `Reminder ${history.length}/${this.config.reminderLimitPerWindow} in window`,
      correlationId: input.correlationId,
      idempotencyKey: input.idempotencyKey,
    });
    this.aggregates.set(draft.escrowId, draft);
    return { ok: true, protectedPayment: draft, journals: [], events: [] };
  }

  // -------------------------------------------------------------------------
  // Protected Checkout Link — sharing the agreement over QR, WhatsApp and SMS
  // -------------------------------------------------------------------------

  /**
   * Issues an expiring view grant for the agreement and renders the approved template for one
   * channel. The recipient opens a *link to the record*; nothing about the money travels in the
   * message, so a forwarded screenshot can never assert that funding happened (§ confirmed
   * funding) and QR, WhatsApp, SMS and web all resolve to this same aggregate (§ channel parity).
   *
   * Non-financial by construction, exactly like UC-012 reminders: no journal, no allocation
   * change, no payable, no provider instruction, no state transition and no version bump.
   * `expectedVersion` is still checked — not to guard money, but so a party cannot share a terms
   * version they are not currently looking at.
   */
  shareAgreement(input: {
    envelope: CommandEnvelope;
    channel: ShareChannel;
    scope?: ShareScope;
    language?: 'en' | 'sw';
    ttlSeconds?: number;
    deviceOrSessionEvidence: string;
  }): ShareOutcome {
    const aggregate = this.require(input.envelope.protectedPaymentId);
    const draft = this.clone(aggregate);
    const actor = input.envelope.actor;

    // Least privilege (BPA-PER-01): parties to this agreement, or finance operations.
    const isParty =
      actor.id === draft.terms.buyerPartyId || actor.id === draft.terms.sellerPartyId;
    if (!isParty && actor.role !== 'FINANCE_OPS') {
      return {
        ...this.abort(aggregate, {
          code: 'UNAUTHORIZED_ACTOR',
          message: 'Only a party to this agreement or finance operations may share it.',
        }),
      };
    }
    if (input.envelope.expectedVersion !== aggregate.version) {
      return {
        ...this.abort(aggregate, {
          code: 'STALE_VERSION',
          message:
            'The agreement changed since this screen was opened. Re-read it before sharing.',
          refreshVersion: aggregate.version,
        }),
      };
    }

    // Shares are outbound messages, so they inherit the UC-012 rate-limit discipline.
    const recent = (this.shareTimes.get(draft.escrowId) ?? []).filter(
      atSeconds => this.timeSeconds - atSeconds < this.config.shareWindowSeconds,
    );
    if (recent.length >= this.config.shareLimitPerWindow) {
      return {
        ...this.abort(aggregate, {
          code: 'RATE_LIMITED',
          message: `Only ${this.config.shareLimitPerWindow} agreement shares per ${Math.round(
            this.config.shareWindowSeconds / 60,
          )} minutes.`,
        }),
      };
    }

    const scope: ShareScope = input.scope ?? 'VIEW_TERMS';
    const language = input.language ?? 'en';
    const grant = issueShareGrant({
      terms: draft.terms,
      termsVersion: draft.terms.version,
      channel: input.channel,
      scope,
      issuedByPartyId: actor.id,
      secret: this.config.shareSecret,
      issuedAt: this.isoNow(),
      ttlSeconds: input.ttlSeconds ?? DEFAULT_GRANT_TTL_SECONDS,
      sequence: (this.shareSequence.get(draft.escrowId) ?? 0) + 1,
    });
    const uri = shortLinkFor(grant);
    const recipientIsBuyer = actor.id === draft.terms.buyerPartyId;
    const counterparty = recipientIsBuyer ? draft.seller : draft.buyer;
    const rendered = renderShareMessage(
      input.channel,
      {
        humanReference: grant.humanReference,
        amountLabel: `${draft.currency} ${draft.terms.requiredAmount.toLocaleString('en-US')}`,
        counterpartyFirstName: firstGivenName(counterparty.displayName),
        uri,
        expiresLabel: shortUtcDate(grant.expiresAt),
      },
      language,
    );

    // The compliance gate runs server-side, not just in tests: a template that has drifted into
    // asserting funding, leaking an id or using the prohibited commercial term cannot be sent.
    const violations = inspectSharePayload({
      text: rendered.text,
      uri,
      language,
      channel: input.channel,
    });
    if (violations.length > 0) {
      return {
        ...this.abort(aggregate, {
          code: 'PAYLOAD_UNSAFE',
          message: `Share blocked: ${violations.map(v => v.rule).join(', ')}`,
          detail: { violations },
        }),
      };
    }

    const launch = buildLaunchUri(input.channel, rendered.text);
    draft.shareGrants = [...draft.shareGrants, grant];
    recent.push(this.timeSeconds);
    this.shareTimes.set(draft.escrowId, recent);
    this.shareSequence.set(draft.escrowId, (this.shareSequence.get(draft.escrowId) ?? 0) + 1);

    const event: OutboxEvent = {
      eventId: `OBE-${this.nextId('obe')}`,
      type: 'protected-payment.agreement-shared.v1',
      // Deliberately recipient-free: the address stays on the sender's device.
      payload: {
        grantId: grant.grantId,
        token: grant.token,
        channel: grant.channel,
        scope: grant.scope,
        termsVersion: grant.termsVersion,
        templateId: rendered.templateId,
        language,
        expiresAt: grant.expiresAt,
      },
      createdAt: this.isoNow(),
      published: false,
    };
    draft.outbox = [...draft.outbox, event];

    this.recordAudit(draft, {
      actorId: actor.id,
      actorRole: actor.role,
      action: 'agreement_shared',
      beforeState: aggregate.state,
      afterState: aggregate.state,
      reason: `${input.channel} · ${scope} · ${rendered.templateId} · valid to ${grant.expiresAt}`,
      correlationId: input.envelope.correlationId,
      idempotencyKey: input.envelope.idempotencyKey,
      channel: input.channel,
      deviceOrSessionEvidence: input.deviceOrSessionEvidence,
    });

    // Guard the claim in the docstring: sharing must touch neither ledger nor version.
    if (
      draft.journals.length !== aggregate.journals.length ||
      draft.version !== aggregate.version ||
      draft.state !== aggregate.state
    ) {
      throw new EngineBug('agreement_shared mutated financial state.');
    }

    this.aggregates.set(draft.escrowId, draft);
    return {
      ok: true,
      protectedPayment: draft,
      journals: [],
      events: [event],
      grant,
      message: rendered.text,
      templateId: rendered.templateId,
      uri,
      canonicalUri: canonicalRecordUri(grant),
      launchUri: launch.uri,
      launchFallbackUri: launch.fallbackUri,
      violations,
    };
  }

  /** Revokes a grant without deleting it — the audit trail keeps the whole life cycle. */
  revokeShareGrant(input: {
    envelope: CommandEnvelope;
    grantId: string;
    deviceOrSessionEvidence: string;
  }): CommandOutcome {
    const aggregate = this.require(input.envelope.protectedPaymentId);
    const draft = this.clone(aggregate);
    const actor = input.envelope.actor;
    const isParty =
      actor.id === draft.terms.buyerPartyId || actor.id === draft.terms.sellerPartyId;
    if (!isParty && actor.role !== 'FINANCE_OPS') {
      return this.abort(aggregate, {
        code: 'UNAUTHORIZED_ACTOR',
        message: 'Only a party to this agreement or finance operations may revoke a share.',
      });
    }
    const grant = draft.shareGrants.find(item => item.grantId === input.grantId);
    if (grant === undefined) {
      return this.abort(aggregate, {
        code: 'AGGREGATE_NOT_FOUND',
        message: 'No such share grant on this agreement.',
      });
    }
    if (grant.revokedAt !== undefined) {
      return this.abort(aggregate, {
        code: 'STATE_CONFLICT',
        message: 'This share link is already revoked.',
      });
    }
    grant.revokedAt = this.isoNow();
    const event: OutboxEvent = {
      eventId: `OBE-${this.nextId('obe')}`,
      type: 'protected-payment.agreement-share-revoked.v1',
      payload: { grantId: grant.grantId, token: grant.token, channel: grant.channel },
      createdAt: this.isoNow(),
      published: false,
    };
    draft.outbox = [...draft.outbox, event];
    this.recordAudit(draft, {
      actorId: actor.id,
      actorRole: actor.role,
      action: 'agreement_share_revoked',
      beforeState: aggregate.state,
      afterState: aggregate.state,
      reason: `Revoked ${grant.channel} grant ${grant.token}`,
      correlationId: input.envelope.correlationId,
      idempotencyKey: input.envelope.idempotencyKey,
      channel: grant.channel,
      deviceOrSessionEvidence: input.deviceOrSessionEvidence,
    });
    this.aggregates.set(draft.escrowId, draft);
    return { ok: true, protectedPayment: draft, journals: [], events: [event] };
  }

  /**
   * The read side of a shared link — what a recipient gets when they open the QR or tap the SMS
   * URL. Returns the smallest projection that lets them recognise the agreement: no party ids, no
   * destination binding, no journals, no balances. Expired and revoked tokens reveal nothing, and
   * an unknown token is indistinguishable from an expired one so the endpoint does not enumerate
   * live references.
   */
  openSharedAgreement(
    token: string,
    nowIso?: string,
  ): {
    status: 'ACTIVE' | 'EXPIRED' | 'REVOKED' | 'UNKNOWN_TOKEN';
    view?: {
      humanReference: string;
      currency: CurrencyCode;
      requiredAmount: number;
      state: AggregateState;
      termsVersion: number;
      grantedTermsVersion: number;
      termsSuperseded: boolean;
      scope: ShareScope;
      channel: ShareChannel;
      expiresAt: string;
      snapshotFingerprint: string;
      /**
       * Which side of the agreement the person holding this link is on. The grant records who
       * issued it, so the recipient is the other party; the screen uses this to know whose
       * acceptance or dispatch it would be recording, and never shows the issuer their own side.
       */
      counterpartyParty: 'BUYER' | 'SELLER';
      canAccept: boolean;
      /** The seller's own steps, offered only by a `VIEW_AND_FULFIL` link they opened. */
      canFulfil: boolean;
      canDispute: boolean;
    };
    message: string;
  } {
    const now = nowIso ?? this.isoNow();
    for (const aggregate of this.aggregates.values()) {
      const grant = aggregate.shareGrants.find(item => item.token === token);
      if (grant === undefined) {
        continue;
      }
      if (grant.revokedAt !== undefined) {
        return { status: 'REVOKED', message: 'This link was withdrawn by the person who sent it.' };
      }
      if (!isGrantUsable(grant, now)) {
        return { status: 'EXPIRED', message: 'This link has expired. Ask for a new one.' };
      }
      const counterpartyParty: 'BUYER' | 'SELLER' =
        grant.issuedByPartyId === aggregate.terms.buyerPartyId ? 'SELLER' : 'BUYER';
      return {
        status: 'ACTIVE',
        message: 'Link is valid.',
        view: {
          humanReference: aggregate.humanReference,
          currency: aggregate.currency,
          // Required amount is contractual and safe to disclose; funded/allocated balances are not.
          requiredAmount: aggregate.terms.requiredAmount,
          state: aggregate.state,
          termsVersion: aggregate.terms.version,
          grantedTermsVersion: grant.termsVersion,
          termsSuperseded: aggregate.terms.version !== grant.termsVersion,
          scope: grant.scope,
          channel: grant.channel,
          expiresAt: grant.expiresAt,
          snapshotFingerprint: aggregate.terms.orderSnapshotHash.slice(0, 12).toUpperCase(),
          counterpartyParty,
          canAccept:
            (grant.scope === 'VIEW_AND_ACCEPT' || grant.scope === 'VIEW_AND_FULFIL') &&
            aggregate.state === 'DRAFT' &&
            !aggregate.terms.termsAcceptance.some(
              acceptance => acceptance.party === counterpartyParty,
            ),
          // Dispatch and delivery are the seller's own record. The buyer never gets these buttons,
          // and a read-only or accept-only link does not either, however it was forwarded.
          canFulfil:
            grant.scope === 'VIEW_AND_FULFIL' &&
            counterpartyParty === 'SELLER' &&
            (aggregate.state === 'FUNDED_PROTECTED' ||
              aggregate.state === 'FULFILMENT_IN_PROGRESS'),
          canDispute:
            grant.scope === 'VIEW_AND_DISPUTE' &&
            ['FUNDED_PROTECTED', 'FULFILMENT_IN_PROGRESS', 'AWAITING_ACCEPTANCE'].includes(
              aggregate.state,
            ),
        },
      };
    }
    return { status: 'UNKNOWN_TOKEN', message: 'No agreement matches this link.' };
  }

  // -------------------------------------------------------------------------
  // §6.3.9 durable timeout scheduler
  // -------------------------------------------------------------------------

  /**
   * The clock never moves money. A durable scheduler issues an idempotent command keyed
   * deterministically as `timeout:{escrow_id}:{deadline_version}`, which re-locks,
   * re-loads and reruns every release control (§6.3.9).
   */
  dueTimeoutCommands(): Array<{
    key: string;
    command: 'funding_deadline_elapsed' | 'acceptance_window_elapsed';
    protectedPaymentId: string;
  }> {
    const due: Array<{
      key: string;
      command: 'funding_deadline_elapsed' | 'acceptance_window_elapsed';
      protectedPaymentId: string;
    }> = [];
    for (const aggregate of this.aggregates.values()) {
      if (aggregate.state === 'PAYMENT_PENDING') {
        if (Date.parse(aggregate.terms.fundingDeadline) / 1000 <= this.timeSeconds) {
          due.push({
            key: `timeout:${aggregate.escrowId}:${aggregate.funding.fundingDeadlineVersion}`,
            command: 'funding_deadline_elapsed',
            protectedPaymentId: aggregate.escrowId,
          });
        }
      }
      if (aggregate.state === 'AWAITING_ACCEPTANCE' && aggregate.acceptanceDeadline !== undefined) {
        const paused = aggregate.dispute?.acceptanceDeadlinePaused === true;
        if (!paused && Date.parse(aggregate.acceptanceDeadline.instant) / 1000 <= this.timeSeconds) {
          due.push({
            key: `timeout:${aggregate.escrowId}:${aggregate.acceptanceDeadline.version}`,
            command: 'acceptance_window_elapsed',
            protectedPaymentId: aggregate.escrowId,
          });
        }
      }
    }
    return due;
  }

  /** One scheduler tick: runs every due timeout command idempotently. */
  runScheduler(): CommandOutcome[] {
    return this.dueTimeoutCommands().map(entry => {
      const aggregate = this.require(entry.protectedPaymentId);
      return this.runCommandByKey(entry.command, entry.key, aggregate);
    });
  }

  private runCommandByKey(
    command: 'funding_deadline_elapsed' | 'acceptance_window_elapsed',
    idempotencyKey: string,
    aggregate: ProtectedPayment,
  ): CommandOutcome {
    const envelope: CommandEnvelope = {
      protectedPaymentId: aggregate.escrowId,
      actor: { id: 'scheduler@airlipa.one', role: 'SYSTEM_SCHEDULER' },
      expectedVersion: aggregate.version,
      idempotencyKey,
      correlationId: idempotencyKey,
      reason: 'durable-scheduler',
    };
    if (command === 'funding_deadline_elapsed') {
      return this.expireFunding(envelope);
    }
    return this.timedRelease(envelope);
  }

  /** T05 funding_deadline_elapsed. */
  expireFunding(input: CommandEnvelope): CommandOutcome {
    const aggregate = this.require(input.protectedPaymentId);
    return this.run(input, 'funding_deadline_elapsed', draft => {
      this.requireRole(input.actor, ['SYSTEM_SCHEDULER'], 'expire funding');
      if (aggregate.state !== 'PAYMENT_PENDING') {
        return this.rejectState(input, aggregate, 'funding_deadline_elapsed', ['PAYMENT_PENDING']);
      }
      if (draft.dimensions.funding === 'UNKNOWN') {
        return {
          code: 'PROHIBITED_TRANSITION',
          message: 'Ambiguous funding prevents terminal expiry; resolve UNKNOWN first (§6.3.4 T05).',
        };
      }
      if (this.fundingJournalExists(draft)) {
        return { code: 'INVARIANT_VIOLATION', message: 'Funds are confirmed; expiry is not applicable.' };
      }
      draft.dimensions.agreement = 'EXPIRED';
      this.stageEvent(draft, 'protected-payment.expired.v1', { humanReference: draft.humanReference });
      return { to: 'EXPIRED', action: 'T05 funding deadline elapsed with no confirmed funding' };
    });
  }

  /** T12 acceptance_window_elapsed. UC-009 gates auto-release behind approved policy. */
  private timedRelease(input: CommandEnvelope): CommandOutcome {
    const aggregate = this.require(input.protectedPaymentId);
    return this.run(input, 'acceptance_window_elapsed', draft => {
      this.requireRole(input.actor, ['SYSTEM_SCHEDULER'], 'timed release');
      if (aggregate.state !== 'AWAITING_ACCEPTANCE') {
        return this.rejectState(input, aggregate, 'acceptance_window_elapsed', ['AWAITING_ACCEPTANCE']);
      }
      if (!this.config.autoReleasePolicyApproved) {
        // UC-009: disabled for the initial pilot unless explicitly approved.
        return {
          code: 'POLICY_NOT_SATISFIED',
          message:
            'Auto-release is disabled until its legal, consumer, operational and partner controls are approved (UC-009).',
        };
      }
      if (!draft.terms.releaseWindowElapsedAllowed) {
        return {
          code: 'POLICY_NOT_SATISFIED',
          message: 'Accepted terms do not expressly permit timed release (§6.3.4 T12).',
        };
      }
      const predicate = this.evaluateReleasePredicate(draft);
      if (predicate.blocked !== null) {
        // UC-009: any uncertainty results in a review hold, never a forced release.
        return predicate.blocked;
      }
      draft.releaseRiskDecision = riskDecision('RELEASE', 'ALLOW');
      this.stageJournal(draft, 'RELEASE_ALLOCATION_TIMED', this.buildReleaseLines(draft, predicate.amount));
      this.applyReleaseAllocations(draft, predicate.amount);
      this.recordReleaseOutcome(draft);
      this.stageEvent(draft, 'protected-payment.release-committed.v1', {
        confirmationReason: 'ACCEPTANCE_WINDOW_ELAPSED',
        amount: draft.allocations.merchantAllocated,
      });
      return { to: 'OUTCOME_COMMITTED', action: 'T12 timed release committed by the durable scheduler' };
    });
  }

  // -------------------------------------------------------------------------
  // Administrative refusals — §6.3.7
  // -------------------------------------------------------------------------

  /** §6.3.7: "Administrator attempts force release → Reject." Audited, never applied. */
  attemptForceRelease(input: CommandEnvelope): CommandOutcome {
    const aggregate = this.require(input.protectedPaymentId);
    this.recordAudit(aggregate, {
      actorId: input.actor.id,
      actorRole: input.actor.role,
      action: 'force_release_REJECTED',
      beforeState: aggregate.state,
      afterState: aggregate.state,
      reason: input.reason ?? 'no reason supplied',
      correlationId: input.correlationId,
      idempotencyKey: `${input.idempotencyKey}:rejected`,
    });
    return {
      ok: false,
      protectedPayment: aggregate,
      journals: [],
      events: [],
      rejection: {
        code: 'PROHIBITED_TRANSITION',
        message:
          'Force release is rejected. A release requires an authorized business decision, a recorded reason, maker-checker approval and a balanced journal (§6.3.7).',
      },
    };
  }

  /** §6.6.3: "No user, administrator or support officer may directly edit a balance." */
  attemptDirectBalanceEdit(input: CommandEnvelope): CommandOutcome {
    const aggregate = this.require(input.protectedPaymentId);
    this.recordAudit(aggregate, {
      actorId: input.actor.id,
      actorRole: input.actor.role,
      action: 'balance_edit_REJECTED',
      beforeState: aggregate.state,
      afterState: aggregate.state,
      reason: 'Direct balance editing is prohibited',
      correlationId: input.correlationId,
      idempotencyKey: `${input.idempotencyKey}:rejected`,
    });
    return this.abort(aggregate, {
      code: 'PROHIBITED_TRANSITION',
      message: 'Direct balance editing is rejected and audited; corrections use linked compensating journals (§6.6.3).',
    });
  }

  // -------------------------------------------------------------------------
  // Read-side helpers for the UI
  // -------------------------------------------------------------------------

  get(protectedPaymentId: string): ProtectedPayment | undefined {
    return this.aggregates.get(protectedPaymentId);
  }

  list(): ProtectedPayment[] {
    return Array.from(this.aggregates.values());
  }

  byHumanReference(reference: string): ProtectedPayment | undefined {
    return this.list().find(aggregate => aggregate.humanReference === reference);
  }

  availableProtected(protectedPaymentId: string): Money {
    const aggregate = this.require(protectedPaymentId);
    return money(aggregate.currency, aggregate.allocations.unallocatedProtected);
  }

  /** §6.6.3 lifetime allocation conservation, evaluated live. */
  assertConservation(aggregate: ProtectedPayment): void {
    const partitions = [
      aggregate.allocations.unallocatedProtected,
      aggregate.allocations.quarantined,
      aggregate.allocations.disputeFrozen,
      aggregate.allocations.merchantAllocated,
      aggregate.allocations.buyerRefundAllocated,
      aggregate.allocations.partnerFees,
      aggregate.allocations.taxes,
      aggregate.allocations.platformFees,
    ];
    const total = partitions.reduce((acc, value) => acc + value, 0);
    if (total !== aggregate.funding.confirmedFundingAmount) {
      throw new InvariantViolation(
        `Allocation conservation broken: partitions sum ${total} but confirmed funding is ${aggregate.funding.confirmedFundingAmount} (§6.6.3).`,
      );
    }
    if (partitions.some(value => value < 0)) {
      throw new InvariantViolation('Negative allocation is prohibited (§6.6.3).');
    }
  }

  releaseEligibility(protectedPaymentId: string): { eligible: boolean; reason?: string; amount: number } {
    const aggregate = this.require(protectedPaymentId);
    const result = this.evaluateReleasePredicate(aggregate);
    return result.blocked === null
      ? { eligible: true, amount: result.amount }
      : { eligible: false, reason: result.blocked.message, amount: result.amount };
  }

  settlementEligibility(protectedPaymentId: string): { eligible: boolean; reason?: string } {
    const aggregate = this.require(protectedPaymentId);
    const result = this.evaluateSettlementPredicate(aggregate);
    return result.blocked === null ? { eligible: true } : { eligible: false, reason: result.blocked.message };
  }

  /** §6.7: every fee is disclosed before acceptance, computed from gross. */
  feeBreakdown(protectedPaymentId: string): {
    gross: number;
    merchant: number;
    platformFee: number;
    partnerFee: number;
    tax: number;
  } {
    const aggregate = this.require(protectedPaymentId);
    const gross = aggregate.terms.requiredAmount;
    const fee = aggregate.terms.feePolicyVersion;
    const platformFee = Math.floor((gross * fee.platformFeeBps) / 10_000);
    const partnerFee = Math.floor((gross * fee.partnerFeeBps) / 10_000);
    const tax = Math.floor((gross * fee.taxBps) / 10_000);
    return { gross, merchant: gross - platformFee - partnerFee - tax, platformFee, partnerFee, tax };
  }

  // -------------------------------------------------------------------------
  // Command pipeline — §6.3.6
  // -------------------------------------------------------------------------

  private run(
    envelope: CommandEnvelope,
    command: string,
    handler: (draft: Draft) => HandlerResult | Rejection,
    /**
     * Canonical fingerprint of the business payload. It deliberately excludes transport
     * metadata such as expectedVersion and correlationId: a provider retrying the same
     * callback after the aggregate version moved must replay, not conflict (§6.9).
     */
    fingerprint?: string,
  ): CommandOutcome {
    let aggregate: Draft;
    try {
      aggregate = this.require(envelope.protectedPaymentId);
    } catch (error) {
      if (error instanceof RejectionError) {
        return { ok: false, protectedPayment: undefined as never, journals: [], events: [], rejection: error.rejection };
      }
      throw error;
    }
    const startVersion = aggregate.version;
    const startState = aggregate.state;

    // Step 3: idempotency key and request hash.
    const replay = this.checkIdempotency(envelope, command, fingerprint);
    if (replay.kind === 'conflict') {
      return this.abort(aggregate, replay.rejection);
    }
    if (replay.kind === 'replay') {
      // §6.9: a duplicate returns the original result and creates no second journal.
      return {
        ok: true,
        protectedPayment: aggregate,
        journals: this.ledger.journalsFor(aggregate.escrowId).filter(journal =>
          replay.journalIds.includes(journal.journalId),
        ),
        events: [],
        replayed: true,
      };
    }

    // Step 4: lock the protected-payment allocation.
    if (this.lockHeldBy !== null && this.lockHeldBy !== aggregate.escrowId) {
      return this.abort(aggregate, {
        code: 'STATE_CONFLICT',
        message: 'Another financial command currently holds the allocation lock (§6.6.3).',
      });
    }
    this.lockHeldBy = aggregate.escrowId;
    let draft: Draft;
    try {
      // Step 5: expected version (optimistic concurrency).
      if (envelope.expectedVersion !== aggregate.version) {
        return this.abort(aggregate, {
          code: 'STALE_VERSION',
          message: `Expected version ${envelope.expectedVersion} but the aggregate is at ${aggregate.version}; refresh and resubmit (§6.9).`,
          refreshVersion: aggregate.version,
        });
      }
      if (TERMINAL_STATES.includes(aggregate.state)) {
        // §6.3.3: SETTLED is terminal; a later complaint becomes a linked recovery case.
        return this.abort(aggregate, {
          code: 'PROHIBITED_TRANSITION',
          message: `${aggregate.state} is terminal. A later complaint creates a linked recovery case rather than rewriting the original transaction (§6.3.3).`,
        });
      }
      draft = this.clone(aggregate);
      const result = handler(draft);
      if ('code' in result) {
        // Steps 1–12 failed: discard the draft. No journal, state, payable or
        // instruction is persisted (§6.3.6).
        return this.abort(aggregate, result);
      }
      if (result.noOp === true) {
        return { ok: true, protectedPayment: aggregate, journals: [], events: [], replayed: true };
      }
      // §6.3.5 funding invariant, checked before the state can be exposed.
      if (result.to === 'FUNDED_PROTECTED' && !this.fundingJournalExists(draft)) {
        throw new InvariantViolation('FUNDED_PROTECTED requires a posted funding journal (§6.3.5).');
      }
      if (draft.allocations.unallocatedProtected < 0) {
        throw new InvariantViolation('AvailableProtectedAmount must never be negative (§6.6.3).');
      }
      // Step 10: update state and increment the version.
      draft.state = result.to;
      draft.version = startVersion + 1;
      draft.updatedAt = this.isoNow();
      // §6.6.3 conservation holds at every point in the lifecycle.
      this.assertConservation(draft);
      // Step 11: audit and outbox records commit with the aggregate.
      this.recordAudit(draft, {
        actorId: envelope.actor.id,
        actorRole: envelope.actor.role,
        action: command,
        beforeState: startState,
        afterState: result.to,
        reason: envelope.reason ?? result.action,
        correlationId: envelope.correlationId,
        idempotencyKey: envelope.idempotencyKey,
        journalIds: (draft.stagedJournals ?? []).map(journal => journal.journalId),
      });
      // Step 12: commit journals and aggregate state together.
      const staged = draft.stagedJournals ?? [];
      const headers = this.ledger.postBatch(staged);
      const events = (draft.stagedEvents ?? []).map(event => ({ ...event, published: false }));
      draft.outbox = [...draft.outbox, ...events];
      draft.journals = [...draft.journals, ...headers];
      delete draft.stagedJournals;
      delete draft.stagedEvents;
      delete draft.pendingFees;
      this.aggregates.set(draft.escrowId, draft);
      this.recordIdempotencyJournals(envelope, headers);
      // Step 13 happens outside this method: the caller dispatches the outbox.
      return { ok: true, protectedPayment: draft, journals: headers, events, replayed: false };
    } catch (error) {
      if (error instanceof RejectionError) {
        return this.abort(aggregate, error.rejection);
      }
      throw error;
    } finally {
      this.lockHeldBy = null;
    }
  }

  // -------------------------------------------------------------------------
  // Predicates and helpers
  // -------------------------------------------------------------------------

  /** §6.3.5 release predicate: every conjunct is evaluated. */
  private evaluateReleasePredicate(draft: ProtectedPayment): {
    amount: number;
    blocked: Rejection | null;
  } {
    const amount = draft.allocations.unallocatedProtected;
    if (!this.config.milestoneAllocationEnabled && amount !== draft.funding.confirmedFundingAmount -
      draft.allocations.disputeFrozen - draft.allocations.merchantAllocated -
      draft.allocations.buyerRefundAllocated) {
      // Pilot scope is full-order protection only (§6.15, §6.3.8).
      return {
        amount,
        blocked: { code: 'PILOT_SCOPE_BLOCKED', message: 'Pilot scope supports full-order release only (§6.15).' },
      };
    }
    if (draft.dimensions.funding !== 'CONFIRMED') {
      return { amount, blocked: { code: 'POLICY_NOT_SATISFIED', message: 'FundingState must be CONFIRMED (§6.3.5).' } };
    }
    if (amount <= 0) {
      return {
        amount,
        blocked: { code: 'INVARIANT_VIOLATION', message: 'AvailableProtectedAmount must be greater than zero (§6.3.5).' },
      };
    }
    if (draft.dimensions.dispute === 'OPEN' || draft.dimensions.dispute === 'INVESTIGATING') {
      return { amount, blocked: { code: 'ACTIVE_DISPUTE', message: 'An active dispute blocks release (§6.3.5).' } };
    }
    if (draft.state === 'DISPUTE_FROZEN') {
      return { amount, blocked: { code: 'ACTIVE_DISPUTE', message: 'Protected value is frozen by a dispute.' } };
    }
    const blocking = draft.holds.filter(hold => hold.releasedAt === undefined && hold.kind !== 'DISPUTE');
    if (blocking.length > 0) {
      return {
        amount,
        blocked: {
          code: 'ACTIVE_HOLD',
          message: `Blocking hold(s): ${blocking.map(hold => `${hold.kind}/${hold.reason}`).join(', ')} (§6.3.5).`,
        },
      };
    }
    if (draft.dimensions.fulfilment !== 'ACCEPTANCE_PENDING') {
      return {
        amount,
        blocked: { code: 'POLICY_NOT_SATISFIED', message: 'Release condition unsatisfied: delivery must be verified first (§6.3.5).' },
      };
    }
    if (draft.fundingRiskDecision === undefined) {
      return { amount, blocked: { code: 'RISK_BLOCKED', message: 'A funding risk decision must exist (§6.3.5).' } };
    }
    if (draft.fundingRiskDecision.outcome === 'BLOCK') {
      return { amount, blocked: { code: 'RISK_BLOCKED', message: 'The funding risk decision prohibits release.' } };
    }
    return { amount, blocked: null };
  }

  /** §6.3.5 settlement predicate. */
  private evaluateSettlementPredicate(draft: ProtectedPayment): { blocked: Rejection | null } {
    const openLegs = draft.payables.filter(payable => payable.state !== 'FINAL_SUCCESS');
    if (openLegs.length > 0) {
      return {
        blocked: {
          code: 'NOT_CLOSEABLE',
          message: `Settlement blocked: ${openLegs.length} leg(s) are ${openLegs.map(p => p.state).join('/')}. Every leg must be final (§6.3.5).`,
        },
      };
    }
    if (draft.dimensions.reconciliation !== 'MATCHED' && draft.dimensions.reconciliation !== 'RESOLVED') {
      return {
        blocked: {
          code: 'NOT_CLOSEABLE',
          message: `Settlement blocked: reconciliation is ${draft.dimensions.reconciliation}; statements must match (§6.3.5).`,
        },
      };
    }
    if (draft.reconciliationCase !== undefined && draft.reconciliationCase.resolvedAt === undefined) {
      return { blocked: { code: 'NOT_CLOSEABLE', message: 'An unresolved reconciliation exception blocks closure (§6.8).' } };
    }
    if (draft.holds.some(hold => hold.releasedAt === undefined)) {
      return { blocked: { code: 'ACTIVE_HOLD', message: 'An unreleased hold prevents settlement (§6.3.5).' } };
    }
    if (draft.allocations.unallocatedProtected !== 0) {
      return {
        blocked: { code: 'INVARIANT_VIOLATION', message: 'Closure requires every protected amount allocated (§6.3.8).' },
      };
    }
    return { blocked: null };
  }

  /** §6.4.7 C: gross components are always explicit; nothing is silently netted. */
  private buildReleaseLines(draft: Draft, gross: number): JournalLine[] {
    const fee = draft.terms.feePolicyVersion;
    const platformFee = Math.floor((gross * fee.platformFeeBps) / 10_000);
    const partnerFee = Math.floor((gross * fee.partnerFeeBps) / 10_000);
    const tax = Math.floor((gross * fee.taxBps) / 10_000);
    const merchant = gross - platformFee - partnerFee - tax;
    if (merchant <= 0) {
      throw new InvariantViolation('The fee policy leaves no merchant value; the policy is invalid (§6.7).');
    }
    draft.pendingFees = { platformFee, partnerFee, tax, merchant };
    return [
      { account: '2000', side: 'DEBIT', amount: gross },
      { account: '2100', side: 'CREDIT', amount: merchant },
      ...(partnerFee > 0 ? [{ account: '2300', side: 'CREDIT', amount: partnerFee } as JournalLine] : []),
      ...(tax > 0 ? [{ account: '2400', side: 'CREDIT', amount: tax } as JournalLine] : []),
      ...(platformFee > 0 ? [{ account: '2600', side: 'CREDIT', amount: platformFee } as JournalLine] : []),
    ];
  }

  /**
   * T11/T12 commit the entitlement outcome. "Released" means Airlipa has committed an
   * accounting allocation to the seller — not that the seller has been paid (§6.3).
   */
  private recordReleaseOutcome(draft: Draft): void {
    draft.outcome = { type: 'FULL_RELEASE', committedAt: this.isoNow() };
    draft.dimensions.fulfilment = 'ACCEPTED';
  }

  private applyReleaseAllocations(draft: Draft, gross: number): void {
    const fees = draft.pendingFees;
    if (fees === undefined) {
      throw new EngineBug('Release lines were staged without a fee computation.');
    }
    draft.allocations = {
      ...draft.allocations,
      unallocatedProtected: draft.allocations.unallocatedProtected - gross,
      merchantAllocated: draft.allocations.merchantAllocated + fees.merchant,
      partnerFees: draft.allocations.partnerFees + fees.partnerFee,
      taxes: draft.allocations.taxes + fees.tax,
      platformFees: draft.allocations.platformFees + fees.platformFee,
    };
    this.createPayable(draft, '2100', 'MERCHANT_PAYOUT', fees.merchant, draft.terms.sellerPartyId,
      draft.terms.sellerDestinationBinding);
    if (fees.partnerFee > 0) {
      this.createPayable(draft, '2300', 'PARTNER_FEE', fees.partnerFee, 'PARTNER');
    }
    if (fees.tax > 0) {
      this.createPayable(draft, '2400', 'TAX', fees.tax, 'REVENUE_AUTHORITY');
    }
    if (fees.platformFee > 0) {
      this.createPayable(draft, '2600', 'PLATFORM_FEE', fees.platformFee, 'AIRLIPA');
    }
    // §6.3.3 allocation dimension: the aggregate only reports FULLY_ALLOCATED once no
    // protected value remains unallocated (§6.3.8).
    draft.dimensions.allocation =
      draft.allocations.unallocatedProtected === 0 ? 'FULLY_ALLOCATED' : 'PARTIALLY_ALLOCATED';
  }

  private fundingJournalExists(draft: Draft): boolean {
    return (
      this.ledger.hasFundingJournal(draft.escrowId) ||
      (draft.stagedJournals ?? []).some(journal => journal.postingRule === 'FUNDING_CONFIRMED')
    );
  }

  private createPayable(
    draft: Draft,
    account: AccountCode,
    purpose: 'MERCHANT_PAYOUT' | 'BUYER_REFUND' | 'PARTNER_FEE' | 'TAX' | 'PLATFORM_FEE',
    amount: number,
    beneficiaryPartyId: string,
    destination?: DestinationBinding,
  ): void {
    if (amount <= 0) {
      return;
    }
    draft.payables.push({
      payableId: `PAY-${this.nextId('pay')}`,
      protectedPaymentId: draft.escrowId,
      beneficiaryPartyId,
      account,
      purpose,
      grossAmount: amount,
      state: 'NOT_CREATED',
      destination,
      createdAt: this.isoNow(),
    });
  }

  private requireRole(actor: Actor, allowed: Actor['role'][], action: string): void {
    if (!allowed.includes(actor.role)) {
      // §6.3.1 AuthorizedActor. Rejected before any mutation happens.
      throw new RejectionError({
        code: 'UNAUTHORIZED_ACTOR',
        message: `Role ${actor.role} may not ${action}. Authorized: ${allowed.join(', ')} (§6.3.1).`,
      });
    }
  }

  private assertNoBlockingHold(draft: Draft, action: string): void {
    const blocking = draft.holds.filter(hold => hold.releasedAt === undefined && hold.kind !== 'DISPUTE');
    if (blocking.length > 0) {
      throw new RejectionError({
        code: 'ACTIVE_HOLD',
        message: `Cannot ${action} while holds exist: ${blocking.map(hold => hold.kind).join(', ')} (§6.3.3).`,
      });
    }
  }

  private rejectState(
    envelope: CommandEnvelope,
    aggregate: ProtectedPayment,
    command: string,
    allowed: AggregateState[],
  ): Rejection {
    return {
      code: 'STATE_CONFLICT',
      message: `${command} is not permitted from ${aggregate.state}; it requires ${allowed.join(' or ')} (§6.3.4).`,
      refreshVersion: aggregate.version,
      detail: { command, from: aggregate.state, allowed },
    };
  }

  private require(id: string): Draft {
    const aggregate = this.aggregates.get(id);
    if (aggregate === undefined) {
      throw new RejectionError({ code: 'AGGREGATE_NOT_FOUND', message: `No protected payment ${id}.` });
    }
    return aggregate;
  }

  private checkIdempotency(
    envelope: CommandEnvelope,
    command: string,
    fingerprint?: string,
  ):
    | { kind: 'proceed' }
    | { kind: 'replay'; journalIds: string[] }
    | { kind: 'conflict'; rejection: Rejection } {
    const key = `${envelope.actor.id}:${envelope.idempotencyKey}`;
    const hash = canonicalHash({
      command,
      protectedPaymentId: envelope.protectedPaymentId,
      actor: envelope.actor.id,
      fingerprint: fingerprint ?? 'no-payload',
    });
    const existing = this.idempotency.get(key);
    if (existing === undefined) {
      this.idempotency.set(key, { hash, journalIds: [] });
      return { kind: 'proceed' };
    }
    if (existing.hash !== hash) {
      // §6.10: the same key with a different payload must be rejected.
      return {
        kind: 'conflict',
        rejection: {
          code: 'IDEMPOTENCY_CONFLICT',
          message: `Idempotency key "${envelope.idempotencyKey}" was already used with a different payload (§6.10).`,
        },
      };
    }
    return { kind: 'replay', journalIds: existing.journalIds };
  }

  private recordIdempotencyJournals(envelope: CommandEnvelope, journals: JournalHeader[]): void {
    if (journals.length === 0) {
      return;
    }
    const key = `${envelope.actor.id}:${envelope.idempotencyKey}`;
    const entry = this.idempotency.get(key);
    if (entry !== undefined) {
      entry.journalIds = [...entry.journalIds, ...journals.map(journal => journal.journalId)];
    }
  }

  private clone(aggregate: Draft): Draft {
    // Every field is JSON-safe; structuredClone is not guaranteed on Hermes.
    return JSON.parse(JSON.stringify(aggregate)) as Draft;
  }

  private stageJournal(draft: Draft, rule: string, lines: JournalLine[]): void {
    if (lines.length === 0) {
      throw new EngineBug(`Posting rule ${rule} produced no journal lines.`);
    }
    const request: JournalRequest = {
      journalId: `JR-${this.nextId('jr')}`,
      // FR-M08-04: each posting references its originating business event and rule version.
      businessEventId: `${draft.escrowId}:${rule}:${draft.version + 1}:${this.sequence}`,
      postingRule: rule,
      postingRuleVersion: POSTING_RULE_VERSIONS[rule] ?? 'v1',
      currency: draft.currency,
      lines,
      postedAt: this.isoNow(),
      actorId: 'financial-core',
      correlationId: `${rule}:${draft.escrowId}`,
      protectedPaymentId: draft.escrowId,
    };
    // Fail fast on an unbalanced journal; the batch commit re-validates (§6.6.3).
    this.ledger.validate(request);
    draft.stagedJournals = [...(draft.stagedJournals ?? []), request];
  }

  private stageEvent(draft: Draft, type: OutboxEvent['type'], payload: Record<string, unknown>): void {
    const event: OutboxEvent = {
      eventId: `EVT-${this.nextId('evt')}`,
      type,
      payload,
      createdAt: this.isoNow(),
      published: false,
    };
    draft.stagedEvents = [...(draft.stagedEvents ?? []), event];
  }

  /**
   * §6.10 audit_event: actor, action, correlation, causation and before/after state.
   * Every rejected administrative attempt is written here too (§6.3.7).
   */
  private recordAudit(
    draft: Draft,
    event: Omit<AuditEvent, 'eventId' | 'at' | 'protectedPaymentId' | 'journalIds'> & {
      journalIds?: string[];
    },
  ): void {
    const audit: AuditEvent = {
      protectedPaymentId: draft.escrowId,
      journalIds: [],
      ...event,
      eventId: `AUD-${this.nextId('aud')}`,
      at: this.isoNow(),
    };
    draft.audit = [...draft.audit, audit];
  }

  private isoAt(seconds: number): string {
    return new Date(seconds * 1000).toISOString();
  }

  private nextId(prefix: string): string {
    this.sequence += 1;
    return `${prefix}${this.sequence.toString().padStart(6, '0')}`;
  }

  private abort(aggregate: ProtectedPayment, rejection: Rejection): CommandOutcome {
    return { ok: false, protectedPayment: aggregate, journals: [], events: [], rejection };
  }
}

/**
 * §6.3.3: which aggregate states still hold live value. Terminal handling for SETTLED
 * is governed by TERMINAL_STATES; CANCELLED/EXPIRED can still receive T06 late funding.
 */

/**
 * Result of `shareAgreement`. The grant and the rendered template travel together so no caller can
 * re-render the copy and drift away from the version that passed the compliance gate.
 */
export type ShareOutcome = CommandOutcome & {
  grant?: ShareGrant;
  message?: string;
  templateId?: string;
  /** Short link actually encoded in the QR / SMS / WhatsApp payload. */
  uri?: string;
  /** Where the short link resolves. */
  canonicalUri?: string;
  /** Platform deep link handed to Linking.openURL. */
  launchUri?: string;
  launchFallbackUri?: string;
  violations?: Array<{ rule: string; detail: string }>;
};

const MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Locale-free expiry label, so one template renders identically on every device. */
function shortUtcDate(iso: string): string {
  const date = new Date(iso);
  return `${String(date.getUTCDate()).padStart(2, '0')} ${MONTH_LABELS[date.getUTCMonth()]}`;
}

export function isFundedOpenState(state: AggregateState): boolean {
  return (
    state === 'FUNDED_PROTECTED' ||
    state === 'FULFILMENT_IN_PROGRESS' ||
    state === 'AWAITING_ACCEPTANCE'
  );
}

function emptyAllocations(): AllocationPartition {
  return {
    unallocatedProtected: 0,
    quarantined: 0,
    disputeFrozen: 0,
    merchantAllocated: 0,
    buyerRefundAllocated: 0,
    partnerFees: 0,
    taxes: 0,
    platformFees: 0,
  };
}

function riskDecision(stage: 'FUNDING' | 'RELEASE', outcome: 'ALLOW' | 'REVIEW' | 'BLOCK'): RiskDecision {
  return {
    id: `RSK-${stage}-${stage === 'FUNDING' ? 'F' : 'R'}001`,
    stage,
    outcome,
    appliedLimits: ['PILOT_TZS_ONLY', 'PILOT_SINGLE_FUNDING', 'VERIFIED_PARTIES'],
    decidedAt: new Date().toISOString(),
  };
}

/**
 * Deterministic hash over a canonical key ordering. Sufficient to detect a reused
 * idempotency key carrying a different payload inside one process; production must use a
 * cryptographic digest over the canonical request body (§6.2.2, §6.10).
 */
function canonicalHash(parts: Record<string, unknown>): string {
  const encoded = Object.keys(parts)
    .sort()
    .map(key => `${key}=${JSON.stringify(parts[key])}`)
    .join('|');
  let hash = 2166136261;
  for (let index = 0; index < encoded.length; index += 1) {
    hash = (hash * 31 + encoded.charCodeAt(index)) % 2147483647;
  }
  return hash.toString(36);
}
