/**
 * Financial-invariant, authorization and terminology tests.
 * §6.6.3 non-negotiable invariants, §6.3.1 allowed-transition predicate, §6.3.7 refusals,
 * FR-M06-09 terminology control.
 */

import {
  ProtectedPaymentEngine,
  createPilotDraft,
  envelope,
  buyerActor,
  sellerActor,
  supportActor,
  analystActor,
  financeOpsActor,
  webhookActor,
  schedulerActor,
  BUYER,
  ANALYST,
  LIFECYCLE_STAGES,
  customerStatusLine,
} from '../src/protectedPayment';
import type { Actor, CommandOutcome, ProtectedPayment } from '../src/protectedPayment';

function env(
  engine: ProtectedPaymentEngine,
  payment: ProtectedPayment,
  actor: Actor,
  reason?: string,
) {
  return envelope(engine.get(payment.escrowId) ?? payment, actor, reason);
}

function must(label: string, outcome: CommandOutcome): ProtectedPayment {
  if (!outcome.ok) {
    throw new Error(`${label} was rejected: ${outcome.rejection?.code} — ${outcome.rejection?.message}`);
  }
  return outcome.protectedPayment;
}

function funded(requiredAmount = 100_000) {
  const engine = new ProtectedPaymentEngine();
  const payment = createPilotDraft(engine, { requiredAmount });
  engine.recordAcceptance({
    protectedPaymentId: payment.escrowId,
    actor: buyerActor,
    party: 'BUYER',
    channel: 'APP',
    language: 'en',
    deviceOrSessionEvidence: 'device:1',
  });
  engine.recordAcceptance({
    protectedPaymentId: payment.escrowId,
    actor: sellerActor,
    party: 'SELLER',
    channel: 'APP',
    language: 'en',
    deviceOrSessionEvidence: 'device:2',
  });
  const accepted = engine.get(payment.escrowId)!;
  engine.markFundingInitiated({ ...env(engine, accepted, buyerActor), intentId: 'INT-1' });
  const outcome = engine.confirmFunding({
    envelope: env(engine, engine.get(payment.escrowId)!, webhookActor),
    providerReference: 'PRV-FUND-1',
    providerEventId: 'PEV-1',
    authenticated: true,
    amount: accepted.terms.requiredAmount,
    currency: 'TZS',
    payerReference: BUYER.partyId,
    providerStatus: 'SUCCESS',
  });
  return { engine, payment: must('fund', outcome) };
}

function balanceOf(engine: ProtectedPaymentEngine, id: string) {
  return engine.ledger.balancesFor(id);
}

/**
 * §6.3 prohibits "delivery notification directly to merchant payout", so a release can
 * only follow verified delivery. Tests that release must walk that step.
 */
function verifyDelivery(engine: ProtectedPaymentEngine, payment: ProtectedPayment) {
  const current = engine.get(payment.escrowId)!;
  engine.startFulfilment(env(engine, current, sellerActor));
  return must(
    'verify delivery',
    engine.verifyDelivery({
      envelope: env(engine, engine.get(payment.escrowId)!, financeOpsActor, 'courier evidence'),
      evidenceRef: 'COURIER-JOB-SAFE',
      evidenceSource: 'COURIER',
      reportedBy: 'COURIER',
    }),
  );
}

describe('§6.6.3 non-negotiable invariants', () => {
  it('rejects an unbalanced journal before commitment', () => {
    const { engine, payment } = funded();
    expect(() =>
      engine.ledger.post({
        journalId: 'JR-BAD-1',
        businessEventId: 'bad-1',
        postingRule: 'TEST',
        postingRuleVersion: 'v1',
        currency: 'TZS',
        lines: [
          { account: '2000', side: 'DEBIT', amount: 100_000 },
          { account: '2100', side: 'CREDIT', amount: 99_999 },
        ],
        postedAt: engine.isoNow(),
        actorId: 'tester',
        correlationId: 'c',
        protectedPaymentId: payment.escrowId,
      }),
    ).toThrow(/Unbalanced journal/);
    // The rejected journal left no trace.
    expect(engine.ledger.allJournals().some(j => j.journalId === 'JR-BAD-1')).toBe(false);
  });

  it('refuses floating-point money', () => {
    const engine = new ProtectedPaymentEngine();
    expect(() => createPilotDraft(engine, { requiredAmount: 100_000.5 })).toThrow(/integer/);
  });

  it('refuses a second journal for the same business event', () => {
    const { engine, payment } = funded();
    const journals = engine.ledger.journalsFor(payment.escrowId);
    expect(() =>
      engine.ledger.post({
        ...journals[0],
        journalId: 'JR-DUP-1',
      }),
    ).toThrow(/already produced journal|one posted financial effect/);
  });

  it('keeps allocation conservation and non-negativity true after every command', () => {
    const { engine, payment } = funded();
    verifyDelivery(engine, payment);
    const released = must(
      'release',
      engine.buyerRelease(env(engine, engine.get(payment.escrowId)!, buyerActor)),
    );
    const total =
      released.allocations.unallocatedProtected +
      released.allocations.disputeFrozen +
      released.allocations.merchantAllocated +
      released.allocations.buyerRefundAllocated +
      released.allocations.partnerFees +
      released.allocations.taxes +
      released.allocations.platformFees;
    expect(total).toBe(released.funding.confirmedFundingAmount);
    expect(Object.values(released.allocations).every(v => v >= 0)).toBe(true);
  });

  it('maintains custody coverage across the whole cycle', () => {
    const { engine, payment } = funded(200_000);
    expect(() => engine.ledger.assertCustodyCoverage(payment.escrowId)).not.toThrow();
    verifyDelivery(engine, payment);
    must('release', engine.buyerRelease(env(engine, engine.get(payment.escrowId)!, buyerActor)));
    expect(() => engine.ledger.assertCustodyCoverage(payment.escrowId)).not.toThrow();
    const balances = balanceOf(engine, payment.escrowId);
    // Release reallocates protected value to payables; custody control value is unchanged.
    expect(balances.balances['1000']).toBe(200_000);
    expect(balances.balances['2100'] + balances.balances['2300'] + balances.balances['2400'] + balances.balances['2600']).toBe(200_000);
    expect(balances.balances['2000']).toBe(0);
  });

  it('exposes no balance-edit function on the ledger', () => {
    const engine = new ProtectedPaymentEngine();
    const ledger = engine.ledger as unknown as Record<string, unknown>;
    for (const forbidden of ['setBalance', 'editBalance', 'adjustBalance', 'deleteJournal', 'updateJournal']) {
      expect(typeof ledger[forbidden]).toBe('undefined');
    }
  });
});

describe('§6.3.1 / §6.3.7 authorization and refusals', () => {
  it('rejects a force release and audits the attempt', () => {
    const { engine, payment } = funded();
    const outcome = engine.attemptForceRelease(env(engine, payment, financeOpsActor, 'manager override'));
    expect(outcome.ok).toBe(false);
    expect(outcome.rejection?.code).toBe('PROHIBITED_TRANSITION');
    const after = engine.get(payment.escrowId)!;
    expect(after.state).toBe('FUNDED_PROTECTED');
    expect(after.audit.some(e => e.action === 'force_release_REJECTED')).toBe(true);
    expect(engine.ledger.journalsFor(payment.escrowId)).toHaveLength(1);
  });

  it('rejects a direct balance edit and audits it', () => {
    const { engine, payment } = funded();
    const outcome = engine.attemptDirectBalanceEdit(env(engine, payment, financeOpsActor, 'quick fix'));
    expect(ok(outcome)).toBe(false);
    expect(outcome.rejection?.message).toMatch(/compensating journals/);
    expect(engine.get(payment.escrowId)!.audit.some(e => e.action === 'balance_edit_REJECTED')).toBe(true);
  });

  it('will not let customer support release money', () => {
    const { engine, payment } = funded();
    const current = engine.get(payment.escrowId)!;
    engine.verifyDelivery({
      envelope: env(engine, current, financeOpsActor),
      evidenceRef: 'COURIER-1',
      evidenceSource: 'COURIER',
      reportedBy: 'COURIER',
    });
    const awaiting = engine.get(payment.escrowId)!;
    const outcome = engine.buyerRelease(env(engine, awaiting, supportActor, 'helpful agent'));
    expect(outcome.ok).toBe(false);
    expect(outcome.rejection?.code).toBe('UNAUTHORIZED_ACTOR');
    // SUPPORT is not even able to decide a dispute (§6.3.4 T14).
    const decision = engine.recordDisputeDecision({
      ...env(engine, awaiting, supportActor),
      outcome: 'RELEASE',
      reasonCode: 'X',
    });
    expect(decision.ok).toBe(false);
  });

  it('requires the assigned, independent analyst to decide', () => {
    const { engine, payment } = funded(400_000);
    const current = engine.get(payment.escrowId)!;
    engine.verifyDelivery({
      envelope: env(engine, current, financeOpsActor),
      evidenceRef: 'COURIER-2',
      evidenceSource: 'COURIER',
      reportedBy: 'COURIER',
    });
    const awaiting = engine.get(payment.escrowId)!;
    const frozen = must(
      'dispute',
      engine.openDispute({
        ...env(engine, awaiting, buyerActor),
        reasonCode: 'NOT_RECEIVED',
        description: 'Nothing arrived.',
        disputedAmount: 400_000,
        evidenceRefs: [],
      }),
    );
    // A different analyst who was not assigned cannot decide.
    const wrongAnalyst = engine.recordDisputeDecision({
      ...env(engine, frozen, { id: 'other-analyst', role: 'ANALYST' }),
      outcome: 'REFUND',
      reasonCode: 'X',
      checkerId: 'someone-else',
    });
    expect(wrongAnalyst.ok).toBe(false);
    expect(wrongAnalyst.rejection?.code).toBe('UNAUTHORIZED_ACTOR');
    // The party who opened the dispute cannot investigate it.
    const selfAssigned = engine.assignAnalyst({
      ...env(engine, frozen, financeOpsActor),
      analystId: BUYER.partyId,
    });
    expect(selfAssigned.ok).toBe(false);
    must('assign', engine.assignAnalyst({ ...env(engine, frozen, financeOpsActor), analystId: ANALYST.partyId }));
    // Above the threshold, maker must equal the assigned analyst and differ from checker.
    const selfChecked = engine.recordDisputeDecision({
      ...env(engine, engine.get(payment.escrowId)!, analystActor),
      outcome: 'REFUND',
      reasonCode: 'NOT_RECEIVED',
      checkerId: ANALYST.partyId,
    });
    expect(selfChecked.ok).toBe(false);
    expect(selfChecked.rejection?.code).toBe('UNAUTHORIZED_ACTOR');
    const decided = engine.recordDisputeDecision({
      ...env(engine, engine.get(payment.escrowId)!, analystActor),
      outcome: 'REFUND',
      reasonCode: 'NOT_RECEIVED',
      checkerId: 'ops-manager',
    });
    expect(decided.ok).toBe(true);
  });

  it('blocks release behind a risk or legal hold', () => {
    const { engine, payment } = funded();
    const current = engine.get(payment.escrowId)!;
    engine.verifyDelivery({
      envelope: env(engine, current, financeOpsActor),
      evidenceRef: 'COURIER-3',
      evidenceSource: 'COURIER',
      reportedBy: 'COURIER',
    });
    engine.placeBlockingHold(engine.get(payment.escrowId)!.escrowId, {
      kind: 'LEGAL',
      reason: 'court order',
      appliedBy: 'legal@airlipa.one',
    });
    const awaiting = engine.get(payment.escrowId)!;
    const outcome = engine.buyerRelease(env(engine, awaiting, buyerActor));
    expect(outcome.ok).toBe(false);
    expect(outcome.rejection?.code).toBe('ACTIVE_HOLD');
    // Fulfilment is also blocked behind a hold (§6.3.4 T07).
    expect(engine.releaseEligibility(payment.escrowId).eligible).toBe(false);
  });

  it('rejects a seller moving an unfunded order into fulfilment (UC-006)', () => {
    const engine = new ProtectedPaymentEngine();
    const payment = createPilotDraft(engine);
    engine.recordAcceptance({
      protectedPaymentId: payment.escrowId,
      actor: buyerActor,
      party: 'BUYER',
      channel: 'APP',
      language: 'en',
      deviceOrSessionEvidence: 'd1',
    });
    engine.recordAcceptance({
      protectedPaymentId: payment.escrowId,
      actor: sellerActor,
      party: 'SELLER',
      channel: 'APP',
      language: 'en',
      deviceOrSessionEvidence: 'd2',
    });
    const outcome = engine.startFulfilment(env(engine, engine.get(payment.escrowId)!, sellerActor));
    expect(outcome.ok).toBe(false);
    expect(outcome.rejection?.code).toBe('PROHIBITED_TRANSITION');
  });

  it('refuses a command whose expected version is stale', () => {
    const { engine, payment } = funded();
    const stale = {
      protectedPaymentId: payment.escrowId,
      actor: buyerActor,
      expectedVersion: 1,
      idempotencyKey: 'stale-1',
      correlationId: 'stale-c',
    };
    const outcome = engine.buyerRelease(stale);
    expect(outcome.ok).toBe(false);
    expect(outcome.rejection?.code).toBe('STALE_VERSION');
    expect(outcome.rejection?.refreshVersion).toBe(engine.get(payment.escrowId)!.version);
  });

  it('blocks settlement until reconciliation is certified', () => {
    const { engine, payment } = funded();
    const awaiting = engine.get(payment.escrowId)!;
    engine.verifyDelivery({
      envelope: env(engine, awaiting, financeOpsActor),
      evidenceRef: 'COURIER-4',
      evidenceSource: 'COURIER',
      reportedBy: 'COURIER',
    });
    const released = must('release', engine.buyerRelease(env(engine, engine.get(payment.escrowId)!, buyerActor)));
    const queued = must('queue', engine.queueTransferInstructions(env(engine, released, schedulerActor)));
    expect(queued.state).toBe('EXECUTION_PENDING');
    engine.dispatchQueuedInstructions(payment.escrowId);
    for (const instruction of engine.get(payment.escrowId)!.instructions) {
      engine.applyProviderResult({
        ...env(engine, engine.get(payment.escrowId)!, webhookActor),
        instructionId: instruction.instructionId,
        authenticated: true,
        rawStatus: 'SUCCESS',
      });
    }
    // All legs final, but reconciliation not yet certified (§6.3.2).
    const early = engine.settle(env(engine, engine.get(payment.escrowId)!, schedulerActor));
    expect(early.ok).toBe(false);
    expect(early.rejection?.code).toBe('NOT_CLOSEABLE');
    must(
      'reconcile',
      engine.recordReconciliationMatch({
        ...env(engine, engine.get(payment.escrowId)!, financeOpsActor),
        statementRef: 'STMT-1',
      }),
    );
    expect(engine.settle(env(engine, engine.get(payment.escrowId)!, schedulerActor)).ok).toBe(true);
  });

  it('treats SETTLED as terminal; a later complaint cannot rewrite it', () => {
    const { engine, payment } = funded();
    const awaiting = engine.get(payment.escrowId)!;
    engine.verifyDelivery({
      envelope: env(engine, awaiting, financeOpsActor),
      evidenceRef: 'COURIER-5',
      evidenceSource: 'COURIER',
      reportedBy: 'COURIER',
    });
    const released = must('release', engine.buyerRelease(env(engine, engine.get(payment.escrowId)!, buyerActor)));
    const queued = must('queue', engine.queueTransferInstructions(env(engine, released, schedulerActor)));
    expect(queued.state).toBe('EXECUTION_PENDING');
    engine.dispatchQueuedInstructions(payment.escrowId);
    for (const instruction of engine.get(payment.escrowId)!.instructions) {
      engine.applyProviderResult({
        ...env(engine, engine.get(payment.escrowId)!, webhookActor),
        instructionId: instruction.instructionId,
        authenticated: true,
        rawStatus: 'SUCCESS',
      });
    }
    engine.recordReconciliationMatch({
      ...env(engine, engine.get(payment.escrowId)!, financeOpsActor),
      statementRef: 'STMT-2',
    });
    const settled = must('settle', engine.settle(env(engine, engine.get(payment.escrowId)!, schedulerActor)));
    const before = engine.ledger.journalsFor(settled.escrowId).length;
    const tooLate = engine.openDispute({
      ...env(engine, settled, buyerActor),
      reasonCode: 'LATE_COMPLAINT',
      description: 'Complaint after settlement.',
      disputedAmount: 10_000,
      evidenceRefs: [],
    });
    expect(tooLate.ok).toBe(false);
    expect(tooLate.rejection?.message).toMatch(/terminal/);
    expect(engine.ledger.journalsFor(settled.escrowId)).toHaveLength(before);
  });
});

describe('FR-M06-09 terminology control', () => {
  it('never uses the word escrow in customer-facing copy', () => {
    for (const stage of LIFECYCLE_STAGES) {
      expect(stage.customerCopy.toLowerCase()).not.toContain('escrow');
      expect(stage.label.toLowerCase()).not.toContain('escrow');
    }
    const states: ProtectedPayment['state'][] = [
      'DRAFT',
      'PAYMENT_PENDING',
      'FUNDED_PROTECTED',
      'FULFILMENT_IN_PROGRESS',
      'AWAITING_ACCEPTANCE',
      'DISPUTE_FROZEN',
      'OUTCOME_COMMITTED',
      'EXECUTION_PENDING',
      'EXECUTION_EXCEPTION',
      'SETTLED',
      'CANCELLED',
      'EXPIRED',
      'FUNDING_EXCEPTION',
    ];
    const { payment } = funded();
    for (const state of states) {
      const copy = customerStatusLine({ ...payment, state }, 'BUYER');
      expect(copy.toLowerCase()).not.toContain('escrow');
    }
  });

  it('does not tell a funded seller they have been paid (§6.5.1)', () => {
    const { engine, payment } = funded();
    const copy = customerStatusLine(engine.get(payment.escrowId)!, 'SELLER');
    expect(copy).toBe('Your payment is funded and protected. You have not been paid yet.');
    expect(copy.toLowerCase()).not.toContain('received your money');
  });
});

function ok(outcome: CommandOutcome) {
  return outcome.ok;
}
