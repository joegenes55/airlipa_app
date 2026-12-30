/**
 * The closed sets, and what a protected payment will cost.
 *
 * A picker with a list compiled into the app is a picker that can offer a bank the server retired.
 * The catalog is the server's answer to "what may I choose", so new code should read it rather than
 * extending a constant.
 *
 * The fee quote is priced by the server for the same reason a receipt cannot print a fee the ledger
 * never charged: the platform, partner and tax split comes from a versioned policy, and the phone
 * has no business recomputing it from basis points it might have cached.
 */

import { request } from './client';
import type { ApiCatalog, FeeQuote } from './types';

export function getCatalog(token: string): Promise<ApiCatalog> {
  return request<ApiCatalog>('/catalog', { token });
}

export function getFeeQuote(token: string, amount: number): Promise<{ fees: FeeQuote }> {
  return request<{ fees: FeeQuote }>('/fees/quote', { token, query: { amount } });
}
