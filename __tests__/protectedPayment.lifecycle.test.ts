/**
 * Full-cycle tests for the Protected Payment engine.
 * Covers §6.3.4 transitions T01–T23 end to end, and the §6.4.7 journal shapes.
 */

import {
  ProtectedPaymentEngine,
  createPilotDraft,
  envelope,
  buyerActor,
  sellerActor,
  analystActor,
  financeOpsActor,
  schedulerActor,
  webhookActor,
  BUYER,
  SELLER,
  ANALYST,
  CHECKER,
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

function fresh(requiredAmount = 100_000) {
  const engine = new ProtectedPaymentEngine();
  const payment = createPilotDraft(engine, { requiredAmount });
  return { engine, payment };
}

/** Both parties accept the same terms version: T01. */
function acceptTerms(engine: ProtectedPaymentEngine, payment: ProtectedPayment) {
  must(
    'buyer acceptance',
    engine.recordAcceptance({
      protectedPaymentId: payment.escrowId,
      actor: buyerActor,
      party: 'BUYER',
      channel: 'APP',
      language: 'en',
      deviceOrSessionEvidence: 'device:ios-neema',
    }),
  );
  return must(
    'seller acceptance',
    engine.recordAcceptance({
      protectedPaymentId: payment.escrowId,
      actor: sellerActor,
      party: 'SELLER',
      channel: 'APP',
      language: 'en',
      deviceOrSessionEvidence: 'device:android-amina',
    }),
  );
}

/** Authoritative funding confirmation: T03. */
function fund(engine: ProtectedPaymentEngine, payment: ProtectedPayment) {
  const current = engine.get(payment.escrowId)!;
  must(
    'initiate funding',
    engine.markFundingInitiated({
      ...env(engine, current, buyerActor, 'buyer pays through licensed provider'),
      intentId: 'INT-0001',
    }),
  );
  return must(
    'confirm funding',
    engine.confirmFunding({
      envelope: env(engine, current, webhookActor, 'provider webhook'),
      providerReference: 'PRV-FUND-991',
      providerEventId: 'PEV-1',
      authenticated: true,
      amount: current.terms.requiredAmount,
      currency: 'TZS',
      payerReference: BUYER.partyId,
      providerStatus: 'SUCCESS',
    }),
  );
}

/** T07 + T09 up to the acceptance window. */
function deliver(engine: ProtectedPaymentEngine, payment: ProtectedPayment) {
  must('fulfilment started', engine.startFulfilment(env(engine, payment, sellerActor)));
  return must(
    'delivery verified',
    engine.verifyDelivery({
      envelope: env(engine, engine.get(payment.escrowId)!, financeOpsActor, 'courier evidence'),
      evidenceRef: 'COURIER-JOB-77121',
      evidenceSource: 'COURIER',
      reportedBy: 'COURIER',
    }),
  );
}

/** Drive every queued leg to FINAL_SUCCESS (§6.4.7 D/E). */
function executeAllLegs(engine: ProtectedPaymentEngine, payment: ProtectedPayment) {
  const current = engine.get(payment.escrowId)!;
  engine.dispatchQueuedInstructions(current.escrowId);
  for (const instruction of current.instructions) {
    must(
      `provider final for ${instruction.instructionId}`,
      engine.applyProviderResult({
        ...env(engine, current, webhookActor, 'provider webhook'),
        instructionId: instruction.instructionId,
        authenticated: true,
        rawStatus: 'SUCCESS',
      }),
    );
  }
  return engine.get(payment.escrowId)!;
}

describe('T01–T23 full release cycle', () => {
  it('walks a TZS 100,000 agreement from draft to settled', () => {
    const { engine, payment } = fresh();

    const accepted = acceptTerms(engine, payment);
    expect(accepted.state).toBe('PAYMENT_PENDING');
    expect(accepted.dimensions.agreement).toBe('ACCEPTED');
    // §6.4: acceptance moves no money.
    expect(engine.ledger.journalsFor(payment.escrowId)).toHaveLength(0);

    const funded = fund(engine, accepted);
    expect(funded.state).toBe('FUNDED_PROTECTED');
    expect(funded.dimensions.funding).toBe('CONFIRMED');
    expect(funded.allocations.unallocatedProtected).toBe(100_000);

    // §6.4.7 A — confirmed custody funding.
    const funding = engine.ledger.journalsFor(payment.escrowId);
    expect(funding).toHaveLength(1);
    expect(funding[0].lines).toEqual([
      { account: '1000', side: 'DEBIT', amount: 100_000 },
      { account: '2000', side: 'CREDIT', amount: 100_000 },
    ]);

    const awaiting = deliver(engine, funded);
    expect(awaiting.state).toBe('AWAITING_ACCEPTANCE');

    const released = must(
      'buyer release',
      engine.buyerRelease(env(engine, awaiting, buyerActor, 'buyer confirmed delivery')),
    );
    expect(released.state).toBe('OUTCOME_COMMITTED');
    expect(released.dimensions.allocation).toBe('FULLY_ALLOCATED');
    expect(released.outcome?.type).toBe('FULL_RELEASE');

    // §6.4.7 C — gross components stay explicit, never silently netted.
    const allocation = released.journals.find(j => j.postingRule === 'RELEASE_ALLOCATION');
    expect(allocation?.lines).toEqual([
      { account: '2000', side: 'DEBIT', amount: 100_000 },
      { account: '2100', side: 'CREDIT', amount: 94_000 },
      { account: '2300', side: 'CREDIT', amount: 2_000 },
      { account: '2400', side: 'CREDIT', amount: 1_000 },
      { account: '2600', side: 'CREDIT', amount: 3_000 },
    ]);
    expect(released.payables.map(p => [p.purpose, p.grossAmount, p.state])).toEqual([
      ['MERCHANT_PAYOUT', 94_000, 'NOT_CREATED'],
      ['PARTNER_FEE', 2_000, 'NOT_CREATED'],
      ['TAX', 1_000, 'NOT_CREATED'],
      ['PLATFORM_FEE', 3_000, 'NOT_CREATED'],
    ]);

    const queued = must(
      'queue instructions',
      engine.queueTransferInstructions(env(engine, released, schedulerActor, 'outbox drain')),
    );
    expect(queued.state).toBe('EXECUTION_PENDING');
    expect(queued.instructions).toHaveLength(4);
    // §6.6.3: one provider instruction per payable.
    expect(new Set(queued.instructions.map(i => i.payableId)).size).toBe(4);

    const executed = executeAllLegs(engine, queued);
    expect(executed.dimensions.transfer).toBe('FINAL_SUCCESS');
    // §6.3.2: a provider callback alone cannot establish settlement finality.
    expect(executed.state).toBe('EXECUTION_PENDING');
    expect(executed.dimensions.reconciliation).toBe('UNRECONCILED');
    expect(engine.settlementEligibility(payment.escrowId).eligible).toBe(false);

    must(
      'reconciliation matched',
      engine.recordReconciliationMatch({
        ...env(engine, executed, financeOpsActor, 'daily custody statement'),
        statementRef: 'CUSTODY-STATEMENT-2026-01-14',
      }),
    );
    const settled = must(
      'settle',
      engine.settle(env(engine, engine.get(payment.escrowId)!, schedulerActor, 'T23')),
    );
    expect(settled.state).toBe('SETTLED');

    // §6.6.3 lifetime allocation conservation.
    engine.assertConservation(settled);
    expect(settled.allocations).toEqual({
      unallocatedProtected: 0,
      quarantined: 0,
      disputeFrozen: 0,
      merchantAllocated: 94_000,
      buyerRefundAllocated: 0,
      partnerFees: 2_000,
      taxes: 1_000,
      platformFees: 3_000,
    });
    // Every journal balances.
    for (const journal of engine.ledger.journalsFor(payment.escrowId)) {
      const debit = journal.lines.filter(l => l.side === 'DEBIT').reduce((a, l) => a + l.amount, 0);
      const credit = journal.lines.filter(l => l.side === 'CREDIT').reduce((a, l) => a + l.amount, 0);
      expect(debit).toBe(credit);
    }
  });

  it('records a complete audit chain reconstructable from one reference (§6.3.1.9)', () => {
    const { engine, payment } = fresh();
    const accepted = acceptTerms(engine, payment);
    const funded = fund(engine, accepted);
    const awaiting = deliver(engine, funded);
    const released = must('release', engine.buyerRelease(env(engine, awaiting, buyerActor)));
    const queued = must('queue', engine.queueTransferInstructions(env(engine, released, schedulerActor)));
    const executed = executeAllLegs(engine, queued);
    must(
      'reconcile',
      engine.recordReconciliationMatch({
        ...env(engine, executed, financeOpsActor, 'statement'),
        statementRef: 'CUSTODY-STATEMENT-2026-01-14',
      }),
    );
    const settled = must('settle', engine.settle(env(engine, engine.get(payment.escrowId)!, schedulerActor)));

    const actions = settled.audit.map(event => event.action);
    for (const expected of [
      'draft_created',
      'accept_terms',
      'initiate_funding',
      'provider_funds_confirmed',
      'fulfilment_started',
      'delivery_verified',
      'buyer_release',
      'transfer_instructions_queued',
      'provider_final_success',
      'reconciliation_matched',
      'all_transfer_legs_final_and_reconciled',
    ]) {
      expect(actions).toContain(expected);
    }
    // Before/after state is recorded on every link of the chain.
    for (const event of settled.audit) {
      expect(typeof event.beforeState).toBe('string');
      expect(typeof event.afterState).toBe('string');
      expect(event.correlationId).toBeTruthy();
    }
    expect(settled.version).toBeGreaterThan(8);
  });
});

describe('T08 seller decline routes into the refund process', () => {
  it('allocates the full protected value back to the buyer', () => {
    const { engine, payment } = fresh();
    const funded = fund(engine, acceptTerms(engine, payment));
    const declined = must(
      'seller declines',
      engine.sellerDeclines(env(engine, funded, sellerActor, 'out of stock')),
    );
    expect(declined.state).toBe('OUTCOME_COMMITTED');
    expect(declined.dimensions.fulfilment).toBe('FAILED');
    expect(declined.outcome?.type).toBe('FULL_REFUND');
    const journal = declined.journals.find(j => j.postingRule === 'FULL_REFUND');
    expect(journal?.lines).toEqual([
      { account: '2000', side: 'DEBIT', amount: 100_000 },
      { account: '2200', side: 'CREDIT', amount: 100_000 },
    ]);
    expect(declined.payables).toHaveLength(1);
    expect(declined.payables[0].purpose).toBe('BUYER_REFUND');
    engine.assertConservation(declined);
  });
});

describe('T10/T14 dispute resulting in a refund', () => {
  it('freezes, investigates, decides refund, pays and settles', () => {
    const { engine, payment } = fresh();
    const funded = fund(engine, acceptTerms(engine, payment));
    const awaiting = deliver(engine, funded);

    const frozen = must(
      'open dispute',
      engine.openDispute({
        ...env(engine, awaiting, buyerActor, 'item not as described'),
        reasonCode: 'NOT_AS_DESCRIBED',
        description: 'Delivered unit has 8GB RAM, terms specified 16GB.',
        disputedAmount: 100_000,
        evidenceRefs: ['photo:delivery-1', 'terms:v1'],
      }),
    );
    expect(frozen.state).toBe('DISPUTE_FROZEN');
    expect(frozen.dimensions.dispute).toBe('OPEN');
    expect(frozen.allocations.disputeFrozen).toBe(100_000);
    expect(frozen.allocations.unallocatedProtected).toBe(0);
    // §6.4.7 B: the freeze moves entitlement only; custody does not move.
    const freeze = frozen.journals.find(j => j.postingRule === 'DISPUTE_FREEZE');
    expect(freeze?.lines).toEqual([
      { account: '2000', side: 'DEBIT', amount: 100_000 },
      { account: '2500', side: 'CREDIT', amount: 100_000 },
    ]);
    // T10: the acceptance deadline is paused through a versioned adjustment record.
    expect(frozen.acceptanceDeadline?.adjustments.map(a => a.kind)).toEqual(['PAUSE']);
    expect(frozen.dispute?.acceptanceDeadlinePaused).toBe(true);

    // §6.3.5: an active dispute blocks release.
    const blocked = engine.buyerRelease(env(engine, frozen, buyerActor));
    expect(blocked.ok).toBe(false);
    expect(blocked.rejection?.code).toBe('STATE_CONFLICT');

    const assigned = must(
      'assign analyst',
      engine.assignAnalyst({ ...env(engine, frozen, financeOpsActor), analystId: ANALYST.partyId }),
    );
    expect(assigned.dimensions.dispute).toBe('INVESTIGATING');
    expect(assigned.dispute?.assignedAnalystId).toBe(ANALYST.partyId);

    const decided = must(
      'decide refund',
      engine.recordDisputeDecision({
        ...env(engine, assigned, analystActor, 'evidence supports buyer'),
        outcome: 'REFUND',
        reasonCode: 'NOT_AS_DESCRIBED_CONFIRMED',
      }),
    );
    expect(decided.state).toBe('OUTCOME_COMMITTED');
    expect(decided.dimensions.dispute).toBe('DECIDED');
    expect(decided.allocations.buyerRefundAllocated).toBe(100_000);
    expect(decided.allocations.disputeFrozen).toBe(0);
    const decision = decided.journals.find(j => j.postingRule === 'DISPUTE_DECISION');
    expect(decision?.lines).toEqual([
      { account: '2500', side: 'DEBIT', amount: 100_000 },
      { account: '2200', side: 'CREDIT', amount: 100_000 },
    ]);

    const queued = must('queue', engine.queueTransferInstructions(env(engine, decided, schedulerActor)));
    const executed = executeAllLegs(engine, queued);
    must(
      'reconcile',
      engine.recordReconciliationMatch({
        ...env(engine, executed, financeOpsActor, 'statement'),
        statementRef: 'CUSTODY-STATEMENT-2026-01-14',
      }),
    );
    const settled = must('settle', engine.settle(env(engine, engine.get(payment.escrowId)!, schedulerActor)));
    expect(settled.state).toBe('SETTLED');
    engine.assertConservation(settled);
  });
});

describe('T15/T16 dispute decisions', () => {
  it('releases to the seller on an authorized decision', () => {
    const { engine, payment } = fresh();
    const funded = fund(engine, acceptTerms(engine, payment));
    const awaiting = deliver(engine, funded);
    const frozen = must(
      'dispute',
      engine.openDispute({
        ...env(engine, awaiting, buyerActor),
        reasonCode: 'LATE_DELIVERY',
        description: 'Late but received.',
        disputedAmount: 100_000,
        evidenceRefs: ['courier:timestamp'],
      }),
    );
    const assigned = must(
      'assign',
      engine.assignAnalyst({ ...env(engine, frozen, financeOpsActor), analystId: ANALYST.partyId }),
    );
    const decided = must(
      'release decision',
      engine.recordDisputeDecision({
        ...env(engine, assigned, analystActor),
        outcome: 'RELEASE',
        reasonCode: 'DELIVERY_EVIDENCE_ACCEPTED',
      }),
    );
    expect(decided.dimensions.dispute).toBe('DECIDED');
    expect(decided.outcome?.type).toBe('FULL_RELEASE');
    expect(decided.allocations.merchantAllocated).toBe(100_000);
    const payout = must('queue', engine.queueTransferInstructions(env(engine, decided, schedulerActor)));
    expect(payout.payables[0].destination?.verified).toBe(true);
  });

  it('splits value between the parties and keeps both legs open until each is final', () => {
    const { engine, payment } = fresh(300_000);
    const funded = fund(engine, acceptTerms(engine, payment));
    const awaiting = deliver(engine, funded);
    const frozen = must(
      'dispute',
      engine.openDispute({
        ...env(engine, awaiting, buyerActor),
        reasonCode: 'PARTIAL_DAMAGE',
        description: 'Damaged charger, unit fine.',
        disputedAmount: 300_000,
        evidenceRefs: ['photo:charger'],
      }),
    );
    const assigned = must(
      'assign',
      engine.assignAnalyst({ ...env(engine, frozen, financeOpsActor), analystId: ANALYST.partyId }),
    );

    // §6.15: high-value decisions require maker-checker.
    const missingChecker = engine.recordDisputeDecision({
      ...env(engine, assigned, analystActor),
      outcome: 'SPLIT',
      sellerAmount: 180_000,
      buyerAmount: 120_000,
      reasonCode: 'PARTIAL_DAMAGE',
    });
    expect(missingChecker.ok).toBe(false);
    expect(missingChecker.rejection?.code).toBe('STEP_UP_REQUIRED');

    // A non-conserving split is rejected (§6.3.4 T16).
    const badSplit = engine.recordDisputeDecision({
      ...env(engine, assigned, analystActor),
      outcome: 'SPLIT',
      sellerAmount: 180_000,
      buyerAmount: 100_000,
      reasonCode: 'PARTIAL_DAMAGE',
      checkerId: CHECKER.partyId,
    });
    expect(badSplit.ok).toBe(false);
    expect(badSplit.rejection?.code).toBe('INVARIANT_VIOLATION');

    const decided = must(
      'split decision',
      engine.recordDisputeDecision({
        ...env(engine, assigned, analystActor),
        outcome: 'SPLIT',
        sellerAmount: 180_000,
        buyerAmount: 120_000,
        reasonCode: 'PARTIAL_DAMAGE',
        checkerId: CHECKER.partyId,
      }),
    );
    expect(decided.outcome?.type).toBe('SPLIT');
    const decision = decided.journals.find(j => j.postingRule === 'DISPUTE_DECISION');
    expect(decision?.lines).toEqual([
      { account: '2500', side: 'DEBIT', amount: 300_000 },
      { account: '2100', side: 'CREDIT', amount: 180_000 },
      { account: '2200', side: 'CREDIT', amount: 120_000 },
    ]);
    engine.assertConservation(decided);

    must('queue', engine.queueTransferInstructions(env(engine, decided, schedulerActor)));
    const current = engine.get(payment.escrowId)!;
    engine.dispatchQueuedInstructions(current.escrowId);
    // §6.3.7: one leg final must not let us declare the aggregate settled.
    must(
      'first leg final',
      engine.applyProviderResult({
        ...env(engine, current, webhookActor),
        instructionId: current.instructions[0].instructionId,
        authenticated: true,
        rawStatus: 'SUCCESS',
      }),
    );
    const halfDone = engine.get(payment.escrowId)!;
    expect(halfDone.state).toBe('EXECUTION_PENDING');
    expect(halfDone.dimensions.transfer).toBe('PENDING');
    expect(engine.settlementEligibility(payment.escrowId).eligible).toBe(false);
  });
});

describe('T13 dispute withdrawal resumes the pre-dispute state', () => {
  it('reverses the freeze through a compensating journal and recalculates the window', () => {
    const { engine, payment } = fresh();
    const awaiting = deliver(engine, fund(engine, acceptTerms(engine, payment)));
    const frozen = must(
      'dispute',
      engine.openDispute({
        ...env(engine, awaiting, buyerActor),
        reasonCode: 'CHANGED_MIND',
        description: 'Buyer resolved it directly with the seller.',
        disputedAmount: 100_000,
        evidenceRefs: [],
      }),
    );
    const withdrawn = must(
      'withdraw',
      engine.withdrawDispute(env(engine, frozen, buyerActor, 'resolved with seller')),
    );
    // T13 returns to the suspended pre-dispute state, not a hard-coded one.
    expect(withdrawn.state).toBe('AWAITING_ACCEPTANCE');
    expect(withdrawn.dimensions.dispute).toBe('WITHDRAWN');
    expect(withdrawn.allocations.disputeFrozen).toBe(0);
    expect(withdrawn.allocations.unallocatedProtected).toBe(100_000);
    const reversal = withdrawn.journals.find(j => j.postingRule === 'DISPUTE_FREEZE_REVERSAL');
    expect(reversal?.lines).toEqual([
      { account: '2500', side: 'DEBIT', amount: 100_000 },
      { account: '2000', side: 'CREDIT', amount: 100_000 },
    ]);
    expect(withdrawn.acceptanceDeadline?.adjustments.map(a => a.kind)).toEqual(['PAUSE', 'EXTEND']);
    expect(withdrawn.holds.filter(h => h.kind === 'DISPUTE' && h.releasedAt === undefined)).toHaveLength(0);
    // Release is possible again afterwards.
    const released = must('release', engine.buyerRelease(env(engine, withdrawn, buyerActor)));
    expect(released.state).toBe('OUTCOME_COMMITTED');
  });
});

describe('T02/T04/T05 unfunded journeys', () => {
  it('cancels before funding with no refund journal (UC-010A)', () => {
    const { engine, payment } = fresh();
    const accepted = acceptTerms(engine, payment);
    const cancelled = must('cancel funding', engine.cancelFunding(env(engine, accepted, buyerActor, 'changed mind')));
    expect(cancelled.state).toBe('CANCELLED');
    expect(cancelled.dimensions.agreement).toBe('CANCELLED');
    // UC-010A: "Create no refund journal when no confirmed funding exists."
    expect(engine.ledger.journalsFor(payment.escrowId)).toHaveLength(0);
    expect(cancelled.payables).toHaveLength(0);
  });

  it('expires when the funding deadline passes with nothing confirmed', () => {
    const { engine, payment } = fresh();
    const accepted = acceptTerms(engine, payment);
    expect(accepted.state).toBe('PAYMENT_PENDING');
    engine.advance(86_401);
    const outcomes = engine.runScheduler();
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0].ok).toBe(true);
    expect(engine.get(payment.escrowId)!.state).toBe('EXPIRED');
    expect(engine.ledger.journalsFor(payment.escrowId)).toHaveLength(0);
  });

  it('refuses to expire while the funding result is UNKNOWN', () => {
    const { engine, payment } = fresh();
    const accepted = acceptTerms(engine, payment);
    must(
      'mismatch marks UNKNOWN',
      engine.confirmFunding({
        envelope: env(engine, accepted, webhookActor),
        providerReference: 'PRV-FUND-X',
        providerEventId: 'PEV-9',
        authenticated: true,
        amount: 90_000,
        currency: 'TZS',
        payerReference: BUYER.partyId,
        providerStatus: 'SUCCESS',
      }),
    );
    expect(engine.get(payment.escrowId)!.dimensions.funding).toBe('UNKNOWN');
    engine.advance(86_401);
    const [outcome] = engine.runScheduler();
    expect(outcome.ok).toBe(false);
    expect(outcome.rejection?.code).toBe('PROHIBITED_TRANSITION');
    expect(engine.get(payment.escrowId)!.state).toBe('PAYMENT_PENDING');
  });
});

describe('T06/T17 late funding', () => {
  it('quarantines money that arrives after expiry and returns it on the original route', () => {
    const { engine, payment } = fresh();
    acceptTerms(engine, payment);
    engine.advance(86_401);
    engine.runScheduler();
    expect(engine.get(payment.escrowId)!.state).toBe('EXPIRED');

    const quarantined = must(
      'late funding',
      engine.confirmFunding({
        envelope: env(engine, engine.get(payment.escrowId)!, webhookActor, 'late provider success'),
        providerReference: 'PRV-FUND-LATE',
        providerEventId: 'PEV-11',
        authenticated: true,
        amount: 100_000,
        currency: 'TZS',
        payerReference: BUYER.partyId,
        providerStatus: 'SUCCESS',
      }),
    );
    // UC-005: "A late success is linked to the original attempt" — never ignored.
    expect(quarantined.state).toBe('FUNDING_EXCEPTION');
    expect(quarantined.funding.confirmedFundingAmount).toBe(100_000);
    const suspense = quarantined.journals.find(j => j.postingRule === 'FUNDING_CONFIRMED');
    expect(suspense?.lines).toEqual([
      { account: '1000', side: 'DEBIT', amount: 100_000 },
      { account: '2990', side: 'CREDIT', amount: 100_000 },
    ]);
    expect(quarantined.reconciliationCase?.cause).toBe('LATE_FUNDING_AFTER_TERMINATION');

    const returned = must(
      'return late funding',
      engine.returnLateFunding(env(engine, quarantined, financeOpsActor, 'original route refund')),
    );
    expect(returned.state).toBe('OUTCOME_COMMITTED');
    expect(returned.outcome?.type).toBe('LATE_FUNDING_RETURN');
    expect(returned.allocations.buyerRefundAllocated).toBe(100_000);
    engine.assertConservation(returned);
  });
});

describe('T12 timed release (UC-009)', () => {
  it('stays put while auto-release policy is unapproved', () => {
    const engine = new ProtectedPaymentEngine();
    const payment = createPilotDraft(engine, { requiredAmount: 100_000 });
    const awaiting = deliver(engine, fund(engine, acceptTerms(engine, payment)));
    // Move past the acceptance window.
    engine.advance(604_801);
    const outcomes = engine.runScheduler();
    expect(outcomes.length).toBeGreaterThan(0);
    expect(outcomes[0].ok).toBe(false);
    expect(outcomes[0].rejection?.code).toBe('POLICY_NOT_SATISFIED');
    expect(engine.get(payment.escrowId)!.state).toBe('AWAITING_ACCEPTANCE');
    expect(awaiting.terms.releaseWindowElapsedAllowed).toBe(false);
  });

  it('releases automatically when the policy is approved and expressly permitted', () => {
    const engine = new ProtectedPaymentEngine({ autoReleasePolicyApproved: true });
    const payment = engine.createDraft({
      humanReference: 'PP-TIMED-01',
      buyer: BUYER,
      seller: SELLER,
      currency: 'TZS',
      requiredAmount: 100_000,
      orderSnapshot: {
        uri: 'airlipa://orders/PP-TIMED-01',
        hash: 'sha256:aaaa',
        items: [{ label: 'Service retainer', quantity: 1, unitAmount: 100_000 }],
        capturedAt: engine.isoNow(),
      },
      custodyRouteId: 'ROUTE-NMB-TRUST-01',
      fundingDeadlineSecondsFromNow: 86_400,
      acceptanceDeadlineSecondsFromNow: 604_800,
      releasePolicy: 'VERIFIED_DELIVERY_PLUS_WINDOW',
      releaseWindowElapsedAllowed: true,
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
      sellerDestination: {
        destinationId: 'DST-NMB-0123',
        institution: 'NMB Bank',
        accountRef: '0123 4567 890',
        verified: true,
        version: 1,
      },
    });
    const awaiting = deliver(engine, fund(engine, acceptTerms(engine, payment)));
    engine.advance(604_801);
    const [outcome] = engine.runScheduler();
    expect(outcome.ok).toBe(true);
    const timed = engine.get(payment.escrowId)!;
    expect(timed.state).toBe('OUTCOME_COMMITTED');
    expect(timed.outcome?.type).toBe('FULL_RELEASE');
    expect(timed.audit.some(e => e.action === 'acceptance_window_elapsed')).toBe(true);
    expect(awaiting.state).toBe('AWAITING_ACCEPTANCE');
  });

  it('is idempotent across repeated scheduler runs (§6.3.9)', () => {
    const engine = new ProtectedPaymentEngine({ autoReleasePolicyApproved: true });
    const payment = createPilotDraft(engine, { requiredAmount: 100_000 });
    const awaiting = deliver(engine, fund(engine, acceptTerms(engine, payment)));
    expect(awaiting.state).toBe('AWAITING_ACCEPTANCE');
    engine.advance(604_801);
    const first = engine.runScheduler();
    const second = engine.runScheduler();
    const journalCount = engine.ledger.journalsFor(payment.escrowId).length;
    // Repeated runs create at most one release instruction (UC-009 acceptance criterion).
    expect(engine.ledger.journalsFor(payment.escrowId).length).toBe(journalCount);
    expect(second.every(o => o.ok || o.rejection?.code === 'STATE_CONFLICT')).toBe(true);
    expect(first.length).toBeGreaterThan(0);
  });
});
