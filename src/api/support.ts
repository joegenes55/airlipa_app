/**
 * Support messages.
 *
 * The send returns the stored message plus the server's confirmation sentence, which is what the
 * screen shows — a locally invented "we'll be in touch" is a promise the server never made.
 */

import { request } from './client';
import type { ApiSupportMessage, SupportSendResult } from './types';

export function getSupportMessages(token: string): Promise<{ messages: ApiSupportMessage[] }> {
  return request<{ messages: ApiSupportMessage[] }>('/support/messages', { token });
}

export function sendSupportMessage(
  token: string,
  input: { subject: string; message: string },
): Promise<SupportSendResult> {
  return request<SupportSendResult>('/support/messages', {
    method: 'POST',
    token,
    body: input,
  });
}
