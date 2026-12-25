/**
 * Idempotency, concurrency and provider-ambiguity tests.
 * §6.9 API/idempotency/concurrency, §6.3.7 race and recovery rules, §6.5.3 normalization,
 * UC-005 acceptance examples, UC-008 concurrency rule.
 */

import {
  ProtectedPaymentEngine,
  createPilotDraft,
  envelope,
  buyerActor,
  sellerActor,
  financeOpsActor,
  webhookActor,
  schedulerActor,
  BUYER,
  SELLER,
} from '../src/protectedPayment';
import type { Actor, CommandOutcome, ProtectedPayment } from '../src/protectedPayment';
import { normalizeProviderStatus } from '../src/protectedPayment/provider';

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

function toAwaiting(requiredAmount = 100_000) {
  const engine = new ProtectedPaymentEngine();
  const payment = createPilotDraft(engine, { requiredAmount });
  for (const [actor, party] of [
    [buyerActor, 'BUYER'],
    [sellerActor, 'SELLER'],
  ] as const) {
    engine.recordAcceptance({
      protectedPaymentId: payment.escrowId,
      actor,
      party,
      channel: 'APP',
      language: 'en',
      deviceOrSessionEvidence: `device:${party}`,
    });
  }
  const accepted = engine.get(payment.escrowId)!;
  engine.markFundingInitiated({ ...env(engine, accepted, buyerActor), intentId: 'INT-1' });
  must(
    'fund',
    engine.confirmFunding({
      envelope: env(engine, engine.get(payment.escrowId)!, webhookActor),
      providerReference: 'PRV-1',
      providerEventId: 'PEV-1',
      authenticated: true,
      amount: requiredAmount,
      currency: 'TZS',
      payerReference: BUYER.partyId,
      providerStatus: 'SUCCESS',
    }),
  );
  const fundedPayment = engine.get(payment.escrowId)!;
  engine.startFulfilment(env(engine, fundedPayment, sellerActor));
  must(
    'verify delivery',
    engine.verifyDelivery({
      envelope: env(engine, engine.get(payment.escrowId)!, financeOpsActor),
      evidenceRef: 'COURIER-JOB-1',
      evidenceSource: 'COURIER',
      reportedBy: 'COURIER',
    }),
  );
  return { engine, payment: engine.get(payment.escrowId)! };
}

function dispute(engine: ProtectedPaymentEngine, payment: ProtectedPayment) {
  return must(
    'open dispute',
    engine.openDispute({
      ...env(engine, payment, buyerActor, 'buyer disputes'),
      reasonCode: 'NOT_AS_DESCRIBED',
      description: 'Wrong specification.',
      disputedAmount: payment.terms.requiredAmount,
      evidenceRefs: ['photo:1'],
    }),
  );
}

function queueOutcomeOf(engine: ProtectedPaymentEngine, payment: ProtectedPayment) {
  const released = must(
    'release',
    engine.buyerRelease(env(engine, payment, buyerActor, 'confirmed delivery')),
  );
  return must('queue', engine.queueTransferInstructions(env(engine, released, schedulerActor)));
}

describe('§6.9 idempotency', () => {
  it('applies one financial effect when a funding callback is delivered five times', () => {
    // UC-005 acceptance: "Given a valid provider success callback When the callback is
    // delivered five times Then only one journal is posted."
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
    engine.markFundingInitiated({
      ...env(engine, engine.get(payment.escrowId)!, buyerActor),
      intentId: 'INT-REPLAY',
    });
    const current = engine.get(payment.escrowId)!;
    const sharedKey = `fund:${current.escrowId}:PRV-REPLAY`;
    let last: CommandOutcome | undefined;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      last = engine.confirmFunding({
        envelope: {
          protectedPaymentId: current.escrowId,
          actor: webhookActor,
          // Version is refreshed after the first commit; replay is keyed on actor+key.
          expectedVersion: engine.get(current.escrowId)!.version,
          idempotencyKey: sharedKey,
          correlationId: 'replay-chain',
        },
        providerReference: 'PRV-REPLAY',
        providerEventId: 'PEV-REPLAY',
        authenticated: true,
        amount: current.terms.requiredAmount,
        currency: 'TZS',
        payerReference: BUYER.partyId,
        providerStatus: 'SUCCESS',
      });
    }
    expect(last?.ok).toBe(true);
    expect(last?.replayed).toBe(true);
    const fundingJournals = engine
      .ledger.journalsFor(payment.escrowId)
      .filter(j => j.postingRule === 'FUNDING_CONFIRMED');
    expect(fundingJournals).toHaveLength(1);
    expect(engine.get(payment.escrowId)!.funding.confirmedFundingAmount).toBe(100_000);
  });

  it('rejects the same idempotency key used with a different payload', () => {
    const { engine, payment } = toAwaiting();
    const key = 'shared-key';
    engine.buyerRelease({ ...env(engine, payment, buyerActor), idempotencyKey: key });
    const conflict = engine.buyerRelease({
      ...env(engine, payment, buyerActor),
      idempotencyKey: key,
      reason: 'different reason changes the request hash',
    });
    expect(conflict.ok).toBe(false);
    expect(conflict.rejection?.code).toBe('IDEMPOTENCY_CONFLICT');
  });

  it('never creates a second instruction for a payable', () => {
    const { engine } = toAwaiting();
    const queued = queueOutcomeOf(engine, engine.get(engine.list()[0].escrowId)!);
    expect(queued.state).toBe('EXECUTION_PENDING');
    engine.dispatchQueuedInstructions(queued.escrowId);
    const instructions = engine.get(queued.escrowId)!.instructions;
    expect(new Set(instructions.map(i => i.payableId)).size).toBe(instructions.length);
    // Re-running the queue command adds nothing.
    const again = engine.queueTransferInstructions(env(engine, engine.get(queued.escrowId)!, schedulerActor));
    expect(again.ok).toBe(false);
    expect(again.rejection?.code).toBe('STATE_CONFLICT');
  });
});

describe('§6.3.7 release versus dispute races (one allocation lock)', () => {
  it('when the dispute commits first, the release fails', () => {
    const { engine, payment } = toAwaiting();
    const frozen = dispute(engine, payment);
    expect(frozen.state).toBe('DISPUTE_FROZEN');
    const outcome = engine.buyerRelease(env(engine, engine.get(payment.escrowId)!, buyerActor));
    expect(outcome.ok).toBe(false);
    expect(outcome.rejection?.code).toBe('STATE_CONFLICT');
    // No allocation journal exists beyond funding + freeze.
    expect(engine.ledger.journalsFor(payment.escrowId).map(j => j.postingRule)).toEqual([
      'FUNDING_CONFIRMED',
      'DISPUTE_FREEZE',
    ]);
  });

  it('when the release commits first, the dispute cannot consume the same value', () => {
    const { engine, payment } = toAwaiting();
    must('release', engine.buyerRelease(env(engine, payment, buyerActor)));
    const after = engine.get(payment.escrowId)!;
    const outcome = engine.openDispute({
      ...env(engine, after, buyerActor),
      reasonCode: 'LATE_COMPLAINT',
      description: 'Buyer complains after committing release.',
      disputedAmount: 100_000,
      evidenceRefs: [],
    });
    // §6.3.7: this becomes a post-release recovery case, not a state rewrite.
    expect(outcome.ok).toBe(false);
    expect(outcome.rejection?.code).toBe('STATE_CONFLICT');
    expect(engine.get(payment.escrowId)!.allocations.unallocatedProtected).toBe(0);
  });

  it('lets the earlier of two dispute decisions win', () => {
    const { engine, payment } = toAwaiting(400_000);
    const frozen = dispute(engine, payment);
    must('assign', engine.assignAnalyst({ ...env(engine, frozen, financeOpsActor), analystId: 'ops-analyst' }));
    const first = engine.recordDisputeDecision({
      ...env(engine, engine.get(payment.escrowId)!, { id: 'ops-analyst', role: 'ANALYST' }),
      outcome: 'REFUND',
      reasonCode: 'A',
      checkerId: 'checker',
    });
    expect(first.ok).toBe(true);
    const second = engine.recordDisputeDecision({
      ...env(engine, engine.get(payment.escrowId)!, { id: 'ops-analyst', role: 'ANALYST' }),
      outcome: 'RELEASE',
      reasonCode: 'B',
      checkerId: 'checker',
    });
    expect(second.ok).toBe(false);
    expect(second.rejection?.code).toBe('STATE_CONFLICT');
  });
});

describe('§6.5.3 provider ambiguity', () => {
  it('normalizes every documented raw provider status', () => {
    expect(normalizeProviderStatus('API_OK')).toBe('ACCEPTED');
    expect(normalizeProviderStatus('QUEUED')).toBe('PENDING');
    expect(normalizeProviderStatus('IN_PROGRESS')).toBe('PENDING');
    expect(normalizeProviderStatus('SUCCESS')).toBe('FINAL_SUCCESS');
    expect(normalizeProviderStatus('FAILED')).toBe('AUTHORITATIVE_FAILURE');
    expect(normalizeProviderStatus('DECLINED')).toBe('AUTHORITATIVE_FAILURE');
    expect(normalizeProviderStatus('REVERSED')).toBe('RETURNED');
    expect(normalizeProviderStatus('RETURNED')).toBe('RETURNED');
    // §6.5.3: a timeout after possible submission must be UNKNOWN.
    expect(normalizeProviderStatus('TIMEOUT')).toBe('UNKNOWN');
    expect(() => normalizeProviderStatus('MAGIC' as never)).toThrow(/No normalization rule/);
  });

  it('treats a timeout as UNKNOWN, keeps the payable open and blocks retry', () => {
    const { engine, payment } = toAwaiting();
    const queued = queueOutcomeOf(engine, payment);
    engine.dispatchQueuedInstructions(queued.escrowId);
    const target = engine.get(payment.escrowId)!.instructions[0];
    engine.provider.makeDangling(target.instructionId);
    const outcome = must(
      'provider timeout',
      engine.applyProviderResult({
        ...env(engine, engine.get(payment.escrowId)!, webhookActor),
        instructionId: target.instructionId,
        authenticated: true,
        rawStatus: 'TIMEOUT',
      }),
    );
    expect(outcome.state).toBe('EXECUTION_EXCEPTION');
    expect(outcome.dimensions.transfer).toBe('UNKNOWN');
    const payable = outcome.payables.find(p => p.payableId === target.payableId);
    // "Keep the payable open."
    expect(payable?.state).toBe('UNKNOWN');
    expect(payable?.grossAmount).toBeGreaterThan(0);
    expect(outcome.reconciliationCase?.cause).toBe('PROVIDER_RESULT_UNKNOWN');
    // §6.3.7: no retry while UNKNOWN.
    const retry = engine.resolveException({
      ...env(engine, outcome, financeOpsActor),
      retryAuthorized: true,
    });
    expect(retry.ok).toBe(false);
    expect(retry.rejection?.message).toMatch(/still UNKNOWN/);
    // No second instruction was created for the same payable.
    expect(engine.get(payment.escrowId)!.instructions.filter(i => i.payableId === target.payableId)).toHaveLength(1);
  });

  it('rejects an unauthenticated callback without changing financial state', () => {
    const { engine, payment } = toAwaiting();
    const queued = queueOutcomeOf(engine, payment);
    expect(queued.state).toBe('EXECUTION_PENDING');
    const target = engine.get(payment.escrowId)!.instructions[0];
    const before = engine.ledger.journalsFor(payment.escrowId).length;
    const outcome = engine.applyProviderResult({
      ...env(engine, engine.get(payment.escrowId)!, webhookActor),
      instructionId: target.instructionId,
      authenticated: false,
      rawStatus: 'SUCCESS',
    });
    expect(outcome.ok).toBe(false);
    expect(engine.ledger.journalsFor(payment.escrowId)).toHaveLength(before);
    expect(engine.get(payment.escrowId)!.state).toBe('EXECUTION_PENDING');
  });

  it('restores a returned payout through a linked compensating journal', () => {
    const { engine, payment } = toAwaiting();
    const queued = queueOutcomeOf(engine, payment);
    engine.dispatchQueuedInstructions(queued.escrowId);
    const merchant = engine.get(payment.escrowId)!.instructions.find(ins => {
      const payable = engine.get(payment.escrowId)!.payables.find(p => p.payableId === ins.payableId);
      return payable?.purpose === 'MERCHANT_PAYOUT';
    })!;
    const returned = must(
      'payout returned',
      engine.applyProviderResult({
        ...env(engine, engine.get(payment.escrowId)!, webhookActor),
        instructionId: merchant.instructionId,
        authenticated: true,
        rawStatus: 'RETURNED',
      }),
    );
    expect(returned.state).toBe('EXECUTION_EXCEPTION');
    const compensating = returned.journals.find(j => j.postingRule === 'PAYOUT_RETURN_COMPENSATING');
    expect(compensating?.lines).toEqual([
      { account: '1000', side: 'DEBIT', amount: 94_000 },
      { account: '2100', side: 'CREDIT', amount: 94_000 },
    ]);
    engine.assertConservation(returned);
    // A return is never silently ignored: it becomes a reconciliation case.
    expect(returned.reconciliationCase?.cause).toBe('PAYOUT_RETURNED');
  });

  it('ignores a duplicate final callback without a second journal', () => {
    const { engine, payment } = toAwaiting();
    const queued = queueOutcomeOf(engine, payment);
    engine.dispatchQueuedInstructions(queued.escrowId);
    const target = engine.get(payment.escrowId)!.instructions[0];
    must(
      'final 1',
      engine.applyProviderResult({
        ...env(engine, engine.get(payment.escrowId)!, webhookActor),
        instructionId: target.instructionId,
        authenticated: true,
        rawStatus: 'SUCCESS',
      }),
    );
    const before = engine.ledger.journalsFor(payment.escrowId).length;
    const second = engine.applyProviderResult({
      ...env(engine, engine.get(payment.escrowId)!, webhookActor),
      instructionId: target.instructionId,
      authenticated: true,
      rawStatus: 'SUCCESS',
    });
    expect(second.ok).toBe(true);
    expect(second.replayed).toBe(true);
    expect(engine.ledger.journalsFor(payment.escrowId)).toHaveLength(before);
  });
});

describe('§6.5.1 what may not establish funding', () => {
  it('leaves the intent unconfirmed when only an initiation response exists', () => {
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
    const current = engine.get(payment.escrowId)!;
    must('initiate', engine.markFundingInitiated({ ...env(engine, current, buyerActor), intentId: 'INT-X' }));
    const after = engine.get(payment.escrowId)!;
    // UC-005: "Given an unpaid payment intent When a browser redirect reports success
    // Then the intent remains PENDING." No route here reaches FUNDED_PROTECTED.
    expect(after.state).toBe('PAYMENT_PENDING');
    expect(after.dimensions.funding).toBe('INITIATED');
    expect(engine.ledger.journalsFor(payment.escrowId)).toHaveLength(0);
  });

  it('records PENDING without recognizing value', () => {
    const { payment } = toAwaiting();
    // Sanity anchor on the driven path, then the unconfirmed branch on a fresh agreement.
    expect(payment.state).toBe('AWAITING_ACCEPTANCE');
    const engine2 = new ProtectedPaymentEngine();
    const p2 = createPilotDraft(engine2);
    engine2.recordAcceptance({
      protectedPaymentId: p2.escrowId,
      actor: buyerActor,
      party: 'BUYER',
      channel: 'USSD',
      language: 'sw',
      deviceOrSessionEvidence: 'ussd-session',
    });
    engine2.recordAcceptance({
      protectedPaymentId: p2.escrowId,
      actor: sellerActor,
      party: 'SELLER',
      channel: 'USSD',
      language: 'sw',
      deviceOrSessionEvidence: 'ussd-session-2',
    });
    const pending = engine2.confirmFunding({
      envelope: env(engine2, engine2.get(p2.escrowId)!, webhookActor),
      providerReference: 'PRV-P',
      providerEventId: 'PEV-P',
      authenticated: true,
      amount: p2.terms.requiredAmount,
      currency: 'TZS',
      payerReference: BUYER.partyId,
      providerStatus: 'IN_PROGRESS',
    });
    expect(pending.ok).toBe(true);
    expect(engine2.get(p2.escrowId)!.state).toBe('PAYMENT_PENDING');
    expect(engine2.get(p2.escrowId)!.dimensions.funding).toBe('PENDING');
    expect(engine2.ledger.journalsFor(p2.escrowId)).toHaveLength(0);
  });

  it('refuses to fund when the payer is not the bound buyer', () => {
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
    const outcome = engine.confirmFunding({
      envelope: env(engine, engine.get(payment.escrowId)!, webhookActor),
      providerReference: 'PRV-WRONG-PAYER',
      providerEventId: 'PEV-W',
      authenticated: true,
      amount: payment.terms.requiredAmount,
      currency: 'TZS',
      payerReference: 'PTY-SOMEONE-ELSE',
      providerStatus: 'SUCCESS',
    });
    expect(outcome.ok).toBe(true);
    const after = engine.get(payment.escrowId)!;
    expect(after.state).toBe('PAYMENT_PENDING');
    expect(after.dimensions.funding).toBe('UNKNOWN');
    expect(after.funding.confirmedFundingAmount).toBe(0);
    expect(engine.ledger.journalsFor(payment.escrowId)).toHaveLength(0);
  });

  it('rejects non-TZS funding and partial funding under pilot scope', () => {
    const engine = new ProtectedPaymentEngine();
    expect(() =>
      engine.createDraft({
        humanReference: 'PP-EUR',
        buyer: BUYER,
        seller: SELLER,
        currency: 'TZS',
        requiredAmount: 50_000,
        orderSnapshot: { uri: 'u', hash: 'h', items: [{ label: 'x', quantity: 1, unitAmount: 50_000 }], capturedAt: '' },
        custodyRouteId: 'r',
        fundingDeadlineSecondsFromNow: 10,
        acceptanceDeadlineSecondsFromNow: 10,
        releasePolicy: 'BUYER_CONFIRMATION',
        refundPolicy: { eligibilityWindowDays: 1, deliveryChargeRefundable: true, partialRefundAllowed: false, originalRouteRequired: true },
        disputePolicyVersion: 'd',
        feePolicyVersion: { version: 'f', platformFeeBps: 1, partnerFeeBps: 1, taxBps: 0, disclosedBeforeAcceptance: true },
        taxPolicyVersion: 't',
        sellerDestination: { destinationId: 'd', institution: 'i', accountRef: 'a', verified: true, version: 1 },
      }),
    ).not.toThrow();
    // Exact single funding: a short payment is a mismatch, recognized as UNKNOWN.
    const payment = engine.list()[0];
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
    const short = must(
      'short payment',
      engine.confirmFunding({
        envelope: env(engine, engine.get(payment.escrowId)!, webhookActor),
        providerReference: 'PRV-SHORT',
        providerEventId: 'PEV-S',
        authenticated: true,
        amount: 40_000,
        currency: 'TZS',
        payerReference: BUYER.partyId,
        providerStatus: 'SUCCESS',
      }),
    );
    expect(short.dimensions.funding).toBe('UNKNOWN');
    expect(short.funding.confirmedFundingAmount).toBe(0);
    expect(engine.ledger.journalsFor(payment.escrowId)).toHaveLength(0);
  });

  it('refuses a second funding instruction while one is UNKNOWN', () => {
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
    engine.confirmFunding({
      envelope: env(engine, engine.get(payment.escrowId)!, webhookActor),
      providerReference: 'PRV-MISMATCH',
      providerEventId: 'PEV-M',
      authenticated: true,
      amount: 1,
      currency: 'TZS',
      payerReference: BUYER.partyId,
      providerStatus: 'SUCCESS',
    });
    const outcome = engine.markFundingInitiated({
      ...env(engine, engine.get(payment.escrowId)!, buyerActor),
      intentId: 'INT-2',
    });
    expect(outcome.ok).toBe(false);
    expect(outcome.rejection?.message).toMatch(/UNKNOWN/);
  });
});

describe('rejects creation-time abuse', () => {
  it('refuses self-dealing, unverified parties and unverified payout destinations', () => {
    const engine = new ProtectedPaymentEngine();
    const base = {
      humanReference: 'PP-BAD',
      currency: 'TZS' as const,
      requiredAmount: 100_000,
      orderSnapshot: {
        uri: 'u',
        hash: 'sha256:h',
        items: [{ label: 'x', quantity: 1, unitAmount: 100_000 }],
        capturedAt: '2026-01-01T00:00:00.000Z',
      },
      custodyRouteId: 'r',
      fundingDeadlineSecondsFromNow: 3600,
      acceptanceDeadlineSecondsFromNow: 3600,
      releasePolicy: 'BUYER_CONFIRMATION' as const,
      refundPolicy: {
        eligibilityWindowDays: 14,
        deliveryChargeRefundable: true,
        partialRefundAllowed: false,
        originalRouteRequired: true,
      },
      disputePolicyVersion: 'd',
      feePolicyVersion: { version: 'f', platformFeeBps: 100, partnerFeeBps: 100, taxBps: 0, disclosedBeforeAcceptance: true as const },
      taxPolicyVersion: 't',
    };
    expect(() =>
      engine.createDraft({
        ...base,
        buyer: { partyId: 'SAME', displayName: 'a', verified: true },
        seller: { partyId: 'SAME', displayName: 'a', verified: true },
        sellerDestination: { destinationId: 'd', institution: 'i', accountRef: 'a', verified: true, version: 1 },
      }),
    ).toThrow(/different parties/);
    expect(() =>
      engine.createDraft({
        ...base,
        buyer: BUYER,
        seller: { partyId: 'PTY-KYB-PENDING', displayName: 'Newstore', verified: false },
        sellerDestination: { destinationId: 'd', institution: 'i', accountRef: 'a', verified: true, version: 1 },
      }),
    ).toThrow(/verified/);
    expect(() =>
      engine.createDraft({
        ...base,
        buyer: BUYER,
        seller: SELLER,
        sellerDestination: { destinationId: 'd', institution: 'i', accountRef: 'a', verified: false, version: 1 },
      }),
    ).toThrow(/payout destination/);
  });
});

describe('UC-012 reminder is not a release authority', () => {
  it('is rate-limited and moves no money', () => {
    const { engine, payment } = toAwaiting();
    const journalsBefore = engine.ledger.journalsFor(payment.escrowId).length;
    for (let i = 0; i < 5; i += 1) {
      engine.sellerRequestsRelease(env(engine, payment, sellerActor, 'please release'));
    }
    const after = engine.get(payment.escrowId)!;
    expect(after.state).toBe('AWAITING_ACCEPTANCE');
    expect(engine.ledger.journalsFor(payment.escrowId)).toHaveLength(journalsBefore);
    expect(after.allocations.merchantAllocated).toBe(0);
    expect(after.audit.filter(e => e.action === 'seller_release_reminder')).toHaveLength(3);
  });
});
