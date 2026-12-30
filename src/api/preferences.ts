/**
 * Language and notification opt-ins.
 *
 * `PUT` is a patch: omitted keys keep their stored value, so a screen that only flips one switch
 * must send only that switch. Sending the whole object back would silently rewrite the two the user
 * did not touch.
 */

import { request } from './client';
import type { ApiPreferences, PreferencesPatch } from './types';

export function getPreferences(token: string): Promise<ApiPreferences> {
  return request<ApiPreferences>('/preferences', { token });
}

export function updatePreferences(
  token: string,
  patch: PreferencesPatch,
): Promise<ApiPreferences> {
  return request<ApiPreferences>('/preferences', { method: 'PUT', token, body: patch });
}
