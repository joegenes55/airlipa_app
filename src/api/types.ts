/**
 * Wire types for the AirLipa API (see API.md).
 *
 * These mirror the JSON the Laravel app actually sends, not the app's own view models — the two
 * differ in places (an agreement's `state` is an enum, the ledger's `kind` is free text) and the
 * mapping belongs in the screen that shows it, not here.
 *
 * Optionality is deliberate: a field the document guarantees is required, and anything a partial
 * or older server may omit stays optional so a missing key degrades instead of throwing.
 */

export type Currency = 'TZS';

/* ------------------------------------------------------------------ account */

export type ApiUser = {
  id: number;
  name: string;
  email: string;
  phone: string | null;
  date_of_birth?: string | null;
  locale?: string;
  biometrics_enabled?: boolean;
};

export type ApiWallet = { balance: number; currency: Currency };

export type TransactionKind = 'sent' | 'received' | 'deposit' | 'bill';

export type TransactionCategory =
  | 'top_up'
  | 'transfer'
  | 'bill'
  | 'government'
  | 'protected_payment';

export type ApiTransaction = {
  id: string;
  title: string;
  detail: string;
  amount: number;
  fee: number;
  kind: TransactionKind;
  category?: TransactionCategory | null;
  status: string;
  date: string;
  at: string;
};

/** What the app's own ledger rows need; the API document adds `received` and `category`. */
export type ApiDashboard = {
  user: ApiUser;
  wallet: ApiWallet;
  identity?: ApiIdentitySummary;
  notifications?: { unread: number };
  protected_payments?: { open: number; awaiting_you: number };
  transactions: ApiTransaction[];
};

export type ApiIdentitySummary = { status: IdentityStatus; verified: boolean };

export type AuthResult = ApiDashboard & { token: string };

/**
 * `POST /register` is non-enumerating: the documented body is a single message, and no token comes
 * back. Some deployments also return the dashboard and token, so both shapes are accepted and the
 * caller decides whether it has a session yet.
 */
export type RegisterResult = { message?: string } & Partial<AuthResult>;

export type ProfileResult = { user: ApiUser } & {
  /** Present when the email address changed: every token is revoked and a new code is sent. */
  verification_required?: boolean;
};

/* ----------------------------------------------------------------- identity */

export type IdentityStatus = 'UNSUBMITTED' | 'PENDING' | 'VERIFIED' | 'REJECTED';

export type IdentityDocumentType =
  | 'NATIONAL_ID'
  | 'PASSPORT'
  | 'DRIVER_LICENSE'
  | 'VOTER_ID';

export type ApiIdentity = {
  status: IdentityStatus;
  verified: boolean;
  can_submit: boolean;
  full_name?: string | null;
  date_of_birth?: string | null;
  document_type?: IdentityDocumentType | null;
  document_reference?: string | null;
  /** The national ID is encrypted at rest and is never returned in full. */
  national_id_masked?: string | null;
  submitted_at?: string | null;
  reviewed_at?: string | null;
  rejection_reason?: string | null;
};

/* ------------------------------------------------------------ notifications */

export type ApiNotification = {
  id: number;
  type: string;
  title: string;
  body: string;
  icon: string;
  data: Record<string, unknown>;
  read: boolean;
  read_at: string | null;
  at: string;
  date: string;
};

export type NotificationsResult = { notifications: ApiNotification[]; unread: number };

export type NotificationReadResult = {
  notification: ApiNotification;
  unread: number;
};

/* -------------------------------------------------------------- preferences */

export type NotificationPreferences = {
  payments: boolean;
  security: boolean;
  offers: boolean;
};

export type ApiPreferences = {
  locale: string;
  available_locales: string[];
  notification_preferences: NotificationPreferences;
};

export type PreferencesPatch = {
  locale?: string;
  notification_preferences?: Partial<NotificationPreferences>;
};

/* ----------------------------------------------------------------- security */

export type ApiDevice = {
  id: number;
  name: string;
  platform: string;
  current: boolean;
  last_active_at: string;
  last_active: string;
};

export type ApiSecurity = {
  pin_set: boolean;
  biometrics_enabled: boolean;
  devices: ApiDevice[];
};

/* ------------------------------------------------------------ beneficiaries */

export type BeneficiaryChannel = 'mobile' | 'bank';

export type ApiBeneficiary = {
  id: number;
  name: string;
  channel: BeneficiaryChannel;
  provider: string;
  /** Mobile destinations come back normalised to +255…; bank destinations stay as typed. */
  destination: string;
  detail?: string;
};

export type NewBeneficiary = {
  name: string;
  channel: BeneficiaryChannel;
  provider: string;
  destination: string;
};

/* ------------------------------------------------------- catalog and fees */

export type FeePolicy = {
  version: string;
  platform_fee_bps: number;
  partner_fee_bps: number;
  tax_bps: number;
};

export type ProtectedPaymentLimits = {
  min: number;
  max: number;
  fee_policy?: FeePolicy;
  dispute_reasons?: DisputeReasonCode[];
  states?: ProtectedPaymentState[];
};

/** Closed sets. Anything the app renders as a fixed choice should come from here. */
export type ApiCatalog = {
  deposit_providers: string[];
  banks: string[];
  bill_providers: string[];
  government_services: string[];
  transfer_limits: { min: number; max: number };
  protected_payment: ProtectedPaymentLimits;
  identity: { document_types: IdentityDocumentType[] };
  locales: { code: string; label: string }[];
  currency: Currency;
};

export type FeeQuote = {
  platform_fee: number;
  partner_fee: number;
  tax: number;
  seller_amount: number;
  fee_policy: FeePolicy;
};

/* ------------------------------------------------------------------ support */

export type ApiSupportMessage = {
  id?: number;
  subject?: string;
  message: string;
  at?: string;
  date?: string;
  [key: string]: unknown;
};

export type SupportSendResult = {
  message: ApiSupportMessage;
  confirmation: string;
};

/* -------------------------------------------------------- protected payments */

export type ProtectedPaymentState =
  | 'DRAFT'
  | 'PAYMENT_PENDING'
  | 'FUNDED_PROTECTED'
  | 'FULFILMENT_IN_PROGRESS'
  | 'AWAITING_ACCEPTANCE'
  | 'DISPUTE_FROZEN'
  | 'OUTCOME_COMMITTED'
  | 'EXECUTION_PENDING'
  | 'EXECUTION_EXCEPTION'
  | 'FUNDING_EXCEPTION'
  | 'SETTLED'
  | 'CANCELLED'
  | 'EXPIRED';

export type ProtectedPaymentRole = 'BUYER' | 'SELLER' | 'OPS' | 'VIEWER';

export type TimelineStepStatus = 'done' | 'current' | 'todo';

export type ProtectedPaymentTimelineStep = {
  key: string;
  label: string;
  detail: string;
  status: TimelineStepStatus;
};

export type DisputeReasonCode =
  | 'NOT_AS_DESCRIBED'
  | 'NEVER_ARRIVED'
  | 'DAMAGED'
  | 'WRONG_ITEM'
  | 'OTHER';

export type ProtectedPaymentParty = { id: number; name: string };

export type ProtectedPaymentFees = {
  platform: number;
  partner: number;
  tax: number;
  total: number;
  seller_receives: number;
};

export type ProtectedPaymentDispute = {
  reason_code: DisputeReasonCode;
  description?: string | null;
  amount?: number | null;
  /** Carried back verbatim: a dispute record is evidence, not a value to re-derive. */
  evidence_refs?: unknown;
  raised_by?: string | null;
  at?: string | null;
  [key: string]: unknown;
};

export type ProtectedPaymentEvent = {
  id: number;
  action: string;
  actor_role: ProtectedPaymentRole;
  actor: string;
  from_state: ProtectedPaymentState;
  to_state: ProtectedPaymentState;
  message: string;
  metadata: Record<string, unknown>;
  at: string;
};

export type ProtectedPaymentActions = {
  can_accept: boolean;
  can_fund: boolean;
  can_dispatch: boolean;
  can_deliver: boolean;
  can_release: boolean;
  can_dispute: boolean;
  can_withdraw_dispute: boolean;
  can_decline: boolean;
  can_cancel: boolean;
  can_decide_dispute: boolean;
  can_share: boolean;
};

export type ProtectedPaymentShare = { deep_link: string; message: string };

export type ProtectedPayment = {
  id: string;
  reference: string;
  title: string;
  description: string;
  state: ProtectedPaymentState;
  state_label: string;
  status_line: string;
  /** Sent back as `expected_version` on the next command so a stale screen cannot act twice. */
  version: number;
  role: ProtectedPaymentRole;
  currency: Currency;
  amount: number;
  fees: ProtectedPaymentFees;
  fee_policy: FeePolicy;
  allocations: { held: number; released: number; refunded: number };
  buyer: ProtectedPaymentParty;
  seller: ProtectedPaymentParty;
  counterparty: ProtectedPaymentParty;
  accepted: { buyer: boolean; seller: boolean };
  dispute: ProtectedPaymentDispute | null;
  courier_reference: string | null;
  outcome_type: string | null;
  timeline: ProtectedPaymentTimelineStep[];
  actions: ProtectedPaymentActions;
  funding_deadline: string | null;
  acceptance_deadline: string | null;
  created_at: string;
  updated_at: string;
  funded_at: string | null;
  delivered_at: string | null;
  settled_at: string | null;
  share: ProtectedPaymentShare;
  /** Present on show and after a command; the list omits it. */
  events?: ProtectedPaymentEvent[];
};

export type ProtectedPaymentListResult = { protected_payments: ProtectedPayment[] };
export type ProtectedPaymentResult = { protected_payment: ProtectedPayment };

export type CreateProtectedPaymentInput = {
  title: string;
  description?: string;
  amount: number;
  seller_email?: string;
  seller_phone?: string;
};

/** Every command may quote the version the caller last saw. */
export type ExpectedVersion = { expected_version?: number };

export type DisputeDecisionInput = ExpectedVersion & {
  seller_amount: number;
  buyer_amount: number;
  reason?: string;
};
