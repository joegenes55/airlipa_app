/**
 * Airlipa One — Protected Payment domain types.
 *
 * Source of truth: AIR-ARCH-001 v1.0 "Airlipa One System Architecture & Software
 * Design Specification", sections 6.2 (terms object), 6.3 (state model),
 * 6.4 (accounts and journals), 6.9 (idempotency/concurrency), 6.10 (data model).
 *
 * TERMINOLOGY CONTROL (FR-M06-09, BPA-BOM-21, §5.2.1):
 *   "escrow" is an internal functional-architecture term only. It must not appear in
 *   customer-facing copy until Gate G0 approves the legal and custody structure.
 *   Customer-facing wording is "Protected Payment" / "Conditional Settlement".
 *   The field name `escrowId` below is intentional and matches the §6.2 terms object.
 */

// ---------------------------------------------------------------------------
// Money — §6.2: "Integer in the smallest provider-supported unit.
// Floating-point values are prohibited."
// ---------------------------------------------------------------------------

/** ISO 4217 currency code. Pilot scope is TZS only (§6.15 Recommended pilot scope). */
export type CurrencyCode = 'TZS';

/**
 * A monetary amount expressed in whole, provider-supported units.
 * Every constructor path validates integrality; binary floating point is never used
 * for value arithmetic beyond exact integer addition/subtraction.
 */
export type Money = {
  readonly currency: CurrencyCode;
  readonly amount: number;
};

export function money(currency: CurrencyCode, amount: number): Money {
  if (!Number.isInteger(amount)) {
    throw new EngineBug(
      `Amount ${amount} is not an integer minor unit. Floating-point money is prohibited (§6.2).`,
    );
  }
  return { currency, amount };
}

export function addMoney(a: Money, b: Money): Money {
  assertSameCurrency(a, b);
  return money(a.currency, a.amount + b.amount);
}

export function subMoney(a: Money, b: Money): Money {
  assertSameCurrency(a, b);
  return money(a.currency, a.amount - b.amount);
}

export function assertSameCurrency(a: Money, b: Money): void {
  if (a.currency !== b.currency) {
    throw new InvariantViolation(
      `Mixed currencies ${a.currency}/${b.currency}: one currency per journal (§6.6.3).`,
    );
  }
}

export function isZero(m: Money): boolean {
  return m.amount === 0;
}

export function formatMoney(m: Money): string {
  return `${m.currency} ${m.amount.toLocaleString('en-US')}`;
}

// ---------------------------------------------------------------------------
// Canonical aggregate states — §6.3.3
// ---------------------------------------------------------------------------

export type AggregateState =
  | 'DRAFT'
  | 'PAYMENT_PENDING'
  | 'FUNDED_PROTECTED'
  | 'FULFILMENT_IN_PROGRESS'
  | 'AWAITING_ACCEPTANCE'
  | 'DISPUTE_FROZEN'
  | 'OUTCOME_COMMITTED'
  | 'EXECUTION_PENDING'
  | 'EXECUTION_EXCEPTION'
  | 'SETTLED'
  | 'CANCELLED'
  | 'EXPIRED'
  | 'FUNDING_EXCEPTION';

/** States from which no further lifecycle transition is permitted. §6.3.3, §6.3.7 */
export const TERMINAL_STATES: readonly AggregateState[] = ['SETTLED'];

/** Aggregate states where protected value may still exist. */
export const OPEN_STATES: readonly AggregateState[] = [
  'DRAFT',
  'PAYMENT_PENDING',
  'FUNDED_PROTECTED',
  'FULFILMENT_IN_PROGRESS',
  'AWAITING_ACCEPTANCE',
  'DISPUTE_FROZEN',
  'OUTCOME_COMMITTED',
  'EXECUTION_PENDING',
  'EXECUTION_EXCEPTION',
  'FUNDING_EXCEPTION',
];

// ---------------------------------------------------------------------------
// Separate internal state dimensions — §6.3.3 "Separate internal state dimensions"
// A single overloaded state (FUNDED/HELD, REFUNDED/PARTIAL, RESOLVED_RELEASE) is
// explicitly prohibited by §6.3.2.
// ---------------------------------------------------------------------------

export type AgreementState =
  | 'DRAFT'
  | 'OFFERED'
  | 'ACCEPTED'
  | 'CANCELLED'
  | 'EXPIRED';

export type FundingState =
  | 'NOT_STARTED'
  | 'INITIATED'
  | 'PENDING'
  | 'UNKNOWN'
  | 'CONFIRMED'
  | 'FAILED'
  | 'RETURNED';

export type FulfilmentState =
  | 'NOT_STARTED'
  | 'IN_PROGRESS'
  | 'DELIVERY_REPORTED'
  | 'DELIVERY_VERIFIED'
  | 'ACCEPTANCE_PENDING'
  | 'ACCEPTED'
  | 'FAILED';

export type DisputeState =
  | 'NONE'
  | 'OPEN'
  | 'INVESTIGATING'
  | 'DECISION_PENDING_APPROVAL'
  | 'DECIDED'
  | 'WITHDRAWN'
  | 'CLOSED';

export type AllocationState =
  | 'NONE'
  | 'HELD'
  | 'PARTIALLY_ALLOCATED'
  | 'FULLY_ALLOCATED';

export type TransferState =
  | 'NOT_CREATED'
  | 'QUEUED'
  | 'SUBMITTED'
  | 'PENDING'
  | 'UNKNOWN'
  | 'FINAL_SUCCESS'
  | 'AUTHORITATIVE_FAILURE'
  | 'RETURNED';

export type ReconciliationState = 'UNRECONCILED' | 'MATCHED' | 'EXCEPTION' | 'RESOLVED';

export type OutcomeType =
  | 'NONE'
  | 'FULL_RELEASE'
  | 'FULL_REFUND'
  | 'SPLIT'
  | 'MILESTONE_RELEASE'
  | 'CANCELLATION_REFUND'
  | 'LATE_FUNDING_RETURN';

export type Dimensions = {
  agreement: AgreementState;
  funding: FundingState;
  fulfilment: FulfilmentState;
  dispute: DisputeState;
  allocation: AllocationState;
  transfer: TransferState;
  reconciliation: ReconciliationState;
  outcomeType: OutcomeType;
};

// ---------------------------------------------------------------------------
// Provider result normalization — §6.5.3
// ---------------------------------------------------------------------------

export type ProviderStatus =
  | 'ACCEPTED'
  | 'PENDING'
  | 'UNKNOWN'
  | 'FINAL_SUCCESS'
  | 'AUTHORITATIVE_FAILURE'
  | 'RETURNED';

// ---------------------------------------------------------------------------
// Actors and authority — §6.3.1 (AuthorizedActor), §6.3.7, §6.6.3
// ---------------------------------------------------------------------------

export type ActorRole =
  | 'BUYER'
  | 'SELLER'
  | 'ANALYST'
  | 'CHECKER'
  | 'SUPPORT'
  | 'SYSTEM_SCHEDULER'
  | 'PROVIDER_WEBHOOK'
  | 'FINANCE_OPS';

export type Actor = {
  id: string;
  role: ActorRole;
  /** True when step-up authentication was completed for this command. §6.2, UC-008 */
  stepUpAuthenticated?: boolean;
};

// ---------------------------------------------------------------------------
// Immutable accepted terms — §6.2
// ---------------------------------------------------------------------------

export type ReleasePolicy =
  /** Buyer explicitly confirms release. */
  | 'BUYER_CONFIRMATION'
  /** Approved milestone approval; out of pilot scope (§6.15, §6.3.8). */
  | 'MILESTONE_APPROVAL'
  /** Verified delivery plus a waiting window; requires approved policy (UC-009). */
  | 'VERIFIED_DELIVERY_PLUS_WINDOW'
  /** An authorized dispute decision released the value. */
  | 'AUTHORIZED_DISPUTE_DECISION';

export type RefundPolicy = {
  eligibilityWindowDays: number;
  /** §6.7: "Do not automatically classify delivery fees as non-refundable." */
  deliveryChargeRefundable: boolean;
  partialRefundAllowed: boolean;
  /** §6.5.2: "Original verified funding route by default". */
  originalRouteRequired: boolean;
};

export type FeePolicyVersion = {
  version: string;
  /** Basis points, applied to gross protected value. Integer math only. */
  platformFeeBps: number;
  partnerFeeBps: number;
  taxBps: number;
  /** §6.7: all fees displayed before acceptance. */
  disclosedBeforeAcceptance: true;
};

export type OrderSnapshot = {
  uri: string;
  /** SHA-256 of the canonical snapshot representation (§6.2, §6.2.2). */
  hash: string;
  items: Array<{ label: string; quantity: number; unitAmount: number }>;
  capturedAt: string;
};

export type TermsAcceptance = {
  party: 'BUYER' | 'SELLER';
  termsVersion: number;
  channel: 'APP' | 'USSD' | 'WEB' | 'ASSISTED';
  language: 'en' | 'sw';
  acceptedAt: string;
  deviceOrSessionEvidence: string;
};

export type RiskDecision = {
  id: string;
  stage: 'FUNDING' | 'RELEASE';
  outcome: 'ALLOW' | 'REVIEW' | 'BLOCK';
  appliedLimits: string[];
  decidedAt: string;
};

export type Party = {
  partyId: string;
  displayName: string;
  /** §6.2: verified parties; immutable after funding. */
  verified: boolean;
};

export type DestinationBinding = {
  destinationId: string;
  institution: string;
  accountRef: string;
  verified: boolean;
  version: number;
};

export type EscrowTerms = {
  escrowId: string;
  humanReference: string;
  buyerPartyId: string;
  sellerPartyId: string;
  orderSnapshot: OrderSnapshot;
  orderSnapshotHash: string;
  currency: CurrencyCode;
  /** Required funding amount, not an editable funded balance (§6.2.1). */
  requiredAmount: number;
  custodyRouteId: string;
  fundingDeadline: string;
  acceptanceDeadline: string;
  releasePolicy: ReleasePolicy;
  /** Absolute instant; pause/extension creates a separate adjustment record (§6.2). */
  releaseWindowElapsedAllowed: boolean;
  refundPolicy: RefundPolicy;
  disputePolicyVersion: string;
  feePolicyVersion: FeePolicyVersion;
  taxPolicyVersion: string;
  sellerDestinationBinding: DestinationBinding;
  termsAcceptance: TermsAcceptance[];
  version: number;
};

// ---------------------------------------------------------------------------
// Ledger — §6.4.2 chart of accounts, §6.6.3 invariants
// ---------------------------------------------------------------------------

export type AccountCode =
  | '1000' // Partner safeguarded funds control
  | '1100' // Provider clearing / in-transit
  | '2000' // Customer protected-payment obligation
  | '2100' // Merchant payable
  | '2200' // Customer refund payable
  | '2300' // Partner fee payable
  | '2400' // Tax payable
  | '2500' // Disputed protected-funds liability
  | '2600' // Airlipa earned-fee payable
  | '2990'; // Reconciliation suspense (unidentified credits)

export const CHART_OF_ACCOUNTS: Record<AccountCode, string> = {
  '1000': 'Partner safeguarded funds control',
  '1100': 'Provider clearing / in-transit',
  '2000': 'Customer protected-payment obligation',
  '2100': 'Merchant payable',
  '2200': 'Customer refund payable',
  '2300': 'Partner fee payable',
  '2400': 'Tax payable',
  '2500': 'Disputed protected-funds liability',
  '2600': 'Airlipa earned-fee payable',
  '2990': 'Reconciliation suspense (unidentified credits)',
};

export type JournalSide = 'DEBIT' | 'CREDIT';

export type JournalLine = {
  account: AccountCode;
  side: JournalSide;
  amount: number;
};

export type JournalHeader = {
  /** Unique journal business key (§6.10). */
  journalId: string;
  businessEventId: string;
  postingRule: string;
  postingRuleVersion: string;
  currency: CurrencyCode;
  lines: JournalLine[];
  postedAt: string;
  actorId: string;
  correlationId: string;
  protectedPaymentId: string;
  /** Posted journals are immutable; corrections use linked compensating journals. */
  reversedByJournalId?: string;
  linksJournalId?: string;
  status: 'POSTED';
};

export type AllocationPartition = {
  unallocatedProtected: number;
  /**
   * §6.3.4 T06: money that arrived after cancellation/expiry is real but not yet under
   * the buyer/seller conditions. It is held in suspense (account 2990) and counted here
   * so allocation conservation stays exact across every state.
   */
  quarantined: number;
  disputeFrozen: number;
  merchantAllocated: number;
  buyerRefundAllocated: number;
  partnerFees: number;
  taxes: number;
  platformFees: number;
};

export type Payable = {
  payableId: string;
  protectedPaymentId: string;
  beneficiaryPartyId: string;
  account: AccountCode;
  purpose: 'MERCHANT_PAYOUT' | 'BUYER_REFUND' | 'PARTNER_FEE' | 'TAX' | 'PLATFORM_FEE';
  grossAmount: number;
  state: TransferState;
  /** One provider instruction per payable (§6.6.3). */
  instructionId?: string;
  destination?: DestinationBinding;
  createdAt: string;
};

export type TransferInstruction = {
  instructionId: string;
  payableId: string;
  providerId: string;
  providerReference?: string;
  idempotencyReference: string;
  amount: number;
  currency: CurrencyCode;
  status: ProviderStatus;
  createdAt: string;
  attempt: number;
};

export type Hold = {
  holdId: string;
  kind: 'DISPUTE' | 'RISK' | 'LEGAL' | 'OPERATIONAL' | 'RECOVERY';
  amount: number;
  reason: string;
  appliedBy: string;
  appliedAt: string;
  releasedAt?: string;
  /** §6.3.3: several holds can exist simultaneously. */
};

export type DisputeCase = {
  caseReference: string;
  openedBy: string;
  reasonCode: string;
  description: string;
  disputedAmount: number;
  state: DisputeState;
  openedAt: string;
  /** §6.3.4 T10: acceptance deadline is paused while frozen. */
  acceptanceDeadlinePaused: boolean;
  assignedAnalystId?: string;
  decision?: {
    outcome: 'RELEASE' | 'REFUND' | 'SPLIT';
    sellerAmount: number;
    buyerAmount: number;
    reasonCode: string;
    decidedBy: string;
    checkedBy?: string;
    decidedAt: string;
  };
  evidenceRefs: string[];
};

/**
 * Outbound sharing of a protected-payment agreement (§ Protected Checkout Link pattern).
 * A grant is a *capability*, not a copy of the record: it carries no terms text, no state and no
 * party identifiers, so it cannot assert anything about funds. State is always read from the
 * authoritative record at open time, which is what keeps every channel on one state machine.
 */
export type ShareChannel = 'QR' | 'WHATSAPP' | 'SMS' | 'LINK';

/**
 * Least-privilege scopes. Nothing here can move money or change state.
 *
 * `VIEW_AND_FULFIL` is the seller's side of an agreement and was added for the 2026-12-28 change
 * that took counterparty actions off the buyer's app: the seller opens the link they were sent and
 * accepts the terms, marks dispatch, adds courier details or declines from there. Every one of
 * those is still a normal engine command issued by the bound seller — the grant only decides which
 * buttons the recipient's screen offers, never what the state machine allows.
 */
export type ShareScope =
  | 'VIEW_TERMS'
  | 'VIEW_AND_ACCEPT'
  | 'VIEW_AND_FULFIL'
  | 'VIEW_AND_DISPUTE';

export type ShareGrant = {
  grantId: string;
  /** Signed, expiring capability token. Never derived from customer data. */
  token: string;
  protectedPaymentId: string;
  /** Non-sequential reference, safe to read aloud in assisted support. */
  humanReference: string;
  /**
   * Terms version the recipient is entitled to see. A later version is never disclosed through
   * an earlier grant (§6.2 versioned terms).
   */
  termsVersion: number;
  scope: ShareScope;
  channel: ShareChannel;
  issuedAt: string;
  expiresAt: string;
  ttlSeconds: number;
  issuedByPartyId: string;
  /** Integrity display for the snapshot; the snapshot itself is fetched from evidence storage. */
  snapshotHash: string;
  revokedAt?: string;
};

export type AuditEvent = {
  eventId: string;
  protectedPaymentId: string;
  actorId: string;
  actorRole: ActorRole;
  action: string;
  beforeState: AggregateState;
  afterState: AggregateState;
  reason?: string;
  correlationId: string;
  causationId?: string;
  at: string;
  idempotencyKey: string;
  journalIds: string[];
  /** §6.3.8: every material action records the channel and device/service identity. */
  channel?: ShareChannel;
  deviceOrSessionEvidence?: string;
};

export type OutboxEvent = {
  eventId: string;
  /** Versioned catalogue names from §6.9. */
  type:
    | 'protected-payment.funding-confirmed.v1'
    | 'protected-payment.release-committed.v1'
    | 'protected-payment.refund-committed.v1'
    | 'protected-payment.dispute-frozen.v1'
    | 'protected-payment.dispute-withdrawn.v1'
    | 'protected-payment.terms-accepted.v1'
    | 'protected-payment.agreement-shared.v1'
    | 'protected-payment.agreement-share-revoked.v1'
    | 'protected-payment.expired.v1'
    | 'protected-payment.cancelled.v1'
    | 'protected-payment.funding-exception.v1'
    | 'transfer.instruction-created.v1'
    | 'transfer.provider-pending.v1'
    | 'transfer.provider-final.v1'
    | 'transfer.returned.v1'
    | 'reconciliation.exception-opened.v1'
    | 'protected-payment.closed.v1';
  payload: Record<string, unknown>;
  createdAt: string;
  published: boolean;
};

export type ReconciliationCase = {
  caseId: string;
  protectedPaymentId: string;
  differenceAmount: number;
  cause: string;
  owner: string;
  openedAt: string;
  expiresAt?: string;
  resolvedAt?: string;
};

// ---------------------------------------------------------------------------
// Commands and results
// ---------------------------------------------------------------------------

/**
 * Common envelope for every state-changing command. §6.3.6 requires all of these
 * fields for the financial command pipeline to run.
 */
export type CommandEnvelope = {
  protectedPaymentId: string;
  actor: Actor;
  /** Optimistic concurrency: every financial command requires the expected version. */
  expectedVersion: number;
  /** Unique per actor and operation; same key + different payload is rejected. */
  idempotencyKey: string;
  correlationId: string;
  reason?: string;
};

export type CommandOutcome = {
  ok: boolean;
  protectedPayment: ProtectedPayment;
  journals: JournalHeader[];
  events: OutboxEvent[];
  rejection?: Rejection;
  /** Returned unchanged when the identical command was replayed. */
  replayed?: boolean;
};

export type RejectionCode =
  | 'STATE_CONFLICT'
  | 'STALE_VERSION'
  | 'IDEMPOTENCY_CONFLICT'
  | 'UNAUTHORIZED_ACTOR'
  | 'PROHIBITED_TRANSITION'
  | 'INVARIANT_VIOLATION'
  | 'ACTIVE_HOLD'
  | 'ACTIVE_DISPUTE'
  | 'RISK_BLOCKED'
  | 'POLICY_NOT_SATISFIED'
  | 'STEP_UP_REQUIRED'
  | 'AMOUNT_MISMATCH'
  | 'AGGREGATE_NOT_FOUND'
  | 'LEDGER_UNBALANCED'
  | 'IMMUTABLE_FIELD'
  | 'NOT_CLOSEABLE'
  | 'RATE_LIMITED'
  | 'PAYLOAD_UNSAFE'
  | 'PILOT_SCOPE_BLOCKED';

export type Rejection = {
  code: RejectionCode;
  message: string;
  /** Field-level detail where useful for API/UI rendering. */
  detail?: Record<string, unknown>;
  refreshVersion?: number;
};

export class RejectionError extends Error {
  readonly rejection: Rejection;
  constructor(rejection: Rejection) {
    super(rejection.message);
    this.name = 'RejectionError';
    this.rejection = rejection;
  }
}

/** A violated non-negotiable financial invariant (§6.6.3). Never downgraded to a warning. */
export class InvariantViolation extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvariantViolation';
  }
}

/** Indicates a defect in the engine rather than a rejected customer command. */
export class EngineBug extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EngineBug';
  }
}

export type ProtectedPayment = {
  /** §6.2: immutable UUIDv7/ULID. Never exposed as the only customer reference. */
  escrowId: string;
  /** Short, non-sequential reference with checksum; safe for assisted support. */
  humanReference: string;
  version: number;
  state: AggregateState;
  dimensions: Dimensions;
  currency: CurrencyCode;
  terms: EscrowTerms;
  buyer: Party;
  seller: Party;
  funding: {
    intentId?: string;
    providerId?: string;
    providerReference?: string;
    /** Derived from posted funding journals, never from a client request (§6.2.1). */
    confirmedFundingAmount: number;
    fundingInstructionCreatedAt?: string;
    fundingDeadlineVersion: number;
  };
  allocations: AllocationPartition;
  payables: Payable[];
  instructions: TransferInstruction[];
  holds: Hold[];
  dispute?: DisputeCase;
  reconciliationCase?: ReconciliationCase;
  journals: JournalHeader[];
  audit: AuditEvent[];
  outbox: OutboxEvent[];
  /** Expiring view grants issued for this agreement (never a financial record). */
  shareGrants: ShareGrant[];
  fundingRiskDecision?: RiskDecision;
  releaseRiskDecision?: RiskDecision;
  /**
   * §6.3.4 T13: a withdrawn dispute resumes the "suspended pre-dispute state", so the
   * state the aggregate occupied before the freeze must be retained.
   */
  preDisputeState?: AggregateState;
  acceptanceDeadline?: {
    instant: string;
    version: number;
    /** Pause/extension creates a separate adjustment record, never overwrites (§6.2). */
    adjustments: Array<{
      adjustmentId: string;
      kind: 'PAUSE' | 'EXTEND';
      at: string;
      reason: string;
      newVersion: number;
    }>;
  };
  outcome?: { type: OutcomeType; committedAt: string };
  createdAt: string;
  updatedAt: string;
};
