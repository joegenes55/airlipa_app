/**
 * Saved recipients.
 *
 * Mobile destinations are normalised by the server (`0754 000 111` → `+255754000111`) and a
 * duplicate on the same channel is refused with a `destination` validation error, so a screen that
 * offers "save this recipient" must show that field error rather than assume it worked.
 */

import { request } from './client';
import type { ApiBeneficiary, NewBeneficiary } from './types';

export function getBeneficiaries(token: string): Promise<{ beneficiaries: ApiBeneficiary[] }> {
  return request<{ beneficiaries: ApiBeneficiary[] }>('/beneficiaries', { token });
}

export function addBeneficiary(
  token: string,
  input: NewBeneficiary,
): Promise<{ beneficiary: ApiBeneficiary }> {
  return request<{ beneficiary: ApiBeneficiary }>('/beneficiaries', {
    method: 'POST',
    token,
    body: input,
  });
}

export function deleteBeneficiary(token: string, beneficiaryId: number): Promise<void> {
  return request<void>(`/beneficiaries/${beneficiaryId}`, { method: 'DELETE', token });
}
