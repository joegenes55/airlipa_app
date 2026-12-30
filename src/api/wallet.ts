/**
 * The ledger and the three sandbox movements that write to it.
 *
 * Nothing here contacts a mobile-money operator, a bank or a biller: the API records a simulated
 * movement and moves the sandbox balance. The fee is returned on the transaction rather than
 * recomputed by the app, because a receipt may only print a fee the ledger actually charged.
 */

import { request } from './client';
import type { ApiTransaction, ApiWallet, TransactionCategory, TransactionKind } from './types';

export type TransactionQuery = {
  kind?: TransactionKind;
  category?: TransactionCategory;
  q?: string;
  limit?: number;
};

export function getTransactions(
  token: string,
  query: TransactionQuery = {},
): Promise<{ transactions: ApiTransaction[] }> {
  return request<{ transactions: ApiTransaction[] }>('/transactions', { token, query: { ...query } });
}

export function getTransaction(
  token: string,
  transactionId: string,
): Promise<{ transaction: ApiTransaction }> {
  return request<{ transaction: ApiTransaction }>(
    `/transactions/${encodeURIComponent(transactionId)}`,
    { token },
  );
}

export type WalletActionResult = { transaction: ApiTransaction; wallet: ApiWallet };

export function createSandboxTransfer(
  token: string,
  input: {
    recipient: string;
    channel: 'mobile' | 'bank';
    provider: string;
    destination: string;
    amount: number;
  },
): Promise<WalletActionResult> {
  return request<WalletActionResult>('/wallet/transfers', { method: 'POST', token, body: input });
}

export function createSandboxDeposit(
  token: string,
  input: { provider: string; destination: string; amount: number },
): Promise<WalletActionResult> {
  return request<WalletActionResult>('/wallet/deposits', { method: 'POST', token, body: input });
}

export function createSandboxBillPayment(
  token: string,
  input: { provider: string; reference: string; amount: number; category?: 'bill' | 'government' },
): Promise<WalletActionResult> {
  return request<WalletActionResult>('/wallet/bills', { method: 'POST', token, body: input });
}
