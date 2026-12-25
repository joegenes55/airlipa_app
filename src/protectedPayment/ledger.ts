/**
 * M08 — Financial Ledger (operational sub-ledger).
 *
 * Implements AIR-ARCH-001 §6.4.2 chart of accounts, §6.6.3 non-negotiable financial
 * invariants, §6.6.4 / §6.4.7 illustrative journals, and FR-M08-01..08.
 *
 * Boundary (M08): "Records obligations; it is not a bank, wallet or safeguarding
 * ledger." The ledger is the ONLY writer of journal entries (FR-M08-05); neither an
 * administrator nor a support officer has a balance-edit function.
 */

import {
  AccountCode,
  CHART_OF_ACCOUNTS,
  CurrencyCode,
  EngineBug,
  InvariantViolation,
  JournalHeader,
  JournalLine,
} from './types';

export type JournalRequest = {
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
  linksJournalId?: string;
};

export type LedgerSnapshot = {
  balances: Record<AccountCode, number>;
  totalDebit: number;
  totalCredit: number;
};

/** Debit-normal asset/control accounts; the rest are liability-normal. §6.4.2 */
const DEBIT_NORMAL: ReadonlySet<AccountCode> = new Set<AccountCode>([
  '1000',
  '1100',
  '2990',
]);

export class FinancialLedger {
  private readonly journals = new Map<string, JournalHeader>();
  private readonly journalIdsByBusinessEvent = new Map<string, string>();
  private periodClosed = false;

  /**
   * Validate a journal without persisting it. Used by the engine to stage journals so
   * that a rejected command leaves no partial journal (§6.3.6).
   */
  validate(request: JournalRequest): void {
    if (this.periodClosed) {
      throw new InvariantViolation(
        'Accounting period is closed; back-dated posting requires an approved adjustment period (FR-M08-07).',
      );
    }
    if (request.lines.length === 0) {
      throw new InvariantViolation('A journal must have at least one line.');
    }
    const existing = this.journalIdsByBusinessEvent.get(request.businessEventId);
    if (existing !== undefined) {
      throw new InvariantViolation(
        `Business event ${request.businessEventId} already produced journal ${existing}: one posted financial effect per business command (§6.6.3).`,
      );
    }
    for (const line of request.lines) {
      if (!Number.isInteger(line.amount)) {
        throw new InvariantViolation(`Non-integer amount ${line.amount} (floating point prohibited, §6.2).`);
      }
      if (line.amount < 0) {
        throw new InvariantViolation('Journal lines must be non-negative; reverse instead (§6.6.3).');
      }
      if (line.amount === 0) {
        throw new InvariantViolation('Zero-value journal lines are not posted.');
      }
      if (!(line.account in CHART_OF_ACCOUNTS)) {
        throw new EngineBug(`Unknown account ${line.account}.`);
      }
    }
    const totalDebit = sum(request.lines.filter(l => l.side === 'DEBIT').map(l => l.amount));
    const totalCredit = sum(request.lines.filter(l => l.side === 'CREDIT').map(l => l.amount));
    if (totalDebit !== totalCredit) {
      // §6.6.3: ∑Debits = ∑Credits must hold for every journal and currency.
      throw new InvariantViolation(
        `Unbalanced journal: debits ${totalDebit} != credits ${totalCredit} (${request.postingRule}).`,
      );
    }
  }

  /**
   * Post a group of journals as one financial-database transaction: either all of them
   * commit or none do. This is what makes "a failure at steps 1-12 must leave no partial
   * journal, state update, payable or provider instruction" true (§6.3.6).
   */
  postBatch(requests: JournalRequest[]): JournalHeader[] {
    const headers: JournalHeader[] = [];
    const seen = new Set<string>();
    for (const request of requests) {
      if (seen.has(request.journalId) || this.journals.has(request.journalId)) {
        // FR-M08-04 / §6.10: unique journal business key.
        throw new InvariantViolation(`Duplicate journal key ${request.journalId}.`);
      }
      seen.add(request.journalId);
      this.validate(request);
      headers.push({ ...request, status: 'POSTED' });
    }
    for (const header of headers) {
      this.journals.set(header.journalId, header);
      this.journalIdsByBusinessEvent.set(header.businessEventId, header.journalId);
    }
    return headers;
  }

  /**
   * FR-M08-02: every journal shall balance before commitment. Delegates to postBatch so
   * a single journal and a group of journals commit through identical rules.
   */
  post(request: JournalRequest): JournalHeader {
    if (this.journals.has(request.journalId)) {
      // FR-M08-04 / §6.10: unique journal business key. Replays return the original.
      return this.journals.get(request.journalId)!;
    }
    return this.postBatch([request])[0];
  }

  /**
   * FR-M08-03: posted journals are immutable. Corrections are expressed as a linked
   * compensating journal, never an edit or a delete.
   */
  postCompensating(
    originalJournalId: string,
    request: Omit<JournalRequest, 'linksJournalId'>,
  ): JournalHeader {
    const original = this.journals.get(originalJournalId);
    if (original === undefined) {
      throw new InvariantViolation(`Cannot compensate unknown journal ${originalJournalId}.`);
    }
    const mirrored: JournalLine[] = original.lines.map(line => ({
      account: line.account,
      side: line.side === 'DEBIT' ? 'CREDIT' : 'DEBIT',
      amount: line.amount,
    }));
    const header = this.post({ ...request, lines: mirrored, linksJournalId: originalJournalId });
    const withLink = { ...original, reversedByJournalId: header.journalId };
    // Rewriting the in-memory record only to point forward at the compensating entry
    // does not alter any posted amount, line or balance (FR-M08-03).
    this.journals.set(originalJournalId, withLink);
    return header;
  }

  balancesFor(protectedPaymentId: string): LedgerSnapshot {
    const balances = Object.fromEntries(
      Object.keys(CHART_OF_ACCOUNTS).map(code => [code, 0]),
    ) as Record<AccountCode, number>;
    let totalDebit = 0;
    let totalCredit = 0;
    for (const journal of this.journals.values()) {
      if (journal.protectedPaymentId !== protectedPaymentId) {
        continue;
      }
      for (const line of journal.lines) {
        const signed =
          DEBIT_NORMAL.has(line.account) === (line.side === 'DEBIT')
            ? line.amount
            : -line.amount;
        balances[line.account] += signed;
        if (line.side === 'DEBIT') {
          totalDebit += line.amount;
        } else {
          totalCredit += line.amount;
        }
      }
    }
    return { balances, totalDebit, totalCredit };
  }

  allJournals(): JournalHeader[] {
    return Array.from(this.journals.values());
  }

  journalsFor(protectedPaymentId: string): JournalHeader[] {
    return this.allJournals().filter(j => j.protectedPaymentId === protectedPaymentId);
  }

  hasFundingJournal(protectedPaymentId: string): boolean {
    return this.journalsFor(protectedPaymentId).some(j => j.postingRule === 'FUNDING_CONFIRMED');
  }

  /**
   * §6.6.3 custody coverage:
   * RecognizedCustodyFunds >= OutstandingProtectedObligations + OutstandingPayables.
   * An unexplained shortfall is a critical incident, not a warning.
   */
  assertCustodyCoverage(protectedPaymentId: string): void {
    const { balances } = this.balancesFor(protectedPaymentId);
    const outstandingObligations =
      balances['2000'] +
      balances['2100'] +
      balances['2200'] +
      balances['2300'] +
      balances['2400'] +
      balances['2500'] +
      balances['2600'];
    if (balances['1000'] < outstandingObligations) {
      throw new InvariantViolation(
        `Custody coverage shortfall: control funds ${balances['1000']} < obligations ${outstandingObligations}. Critical incident (§6.6.3).`,
      );
    }
  }

  closePeriod(): void {
    this.periodClosed = true;
  }

  openPeriod(): void {
    this.periodClosed = false;
  }
}

function sum(values: number[]): number {
  return values.reduce((acc, value) => acc + value, 0);
}
