/**
 * The bell. Unread counts drive the badge; the list is what the screen renders.
 *
 * Reading is a POST per notification because the server is the only thing that knows the count is
 * true — an app that decrements its own badge drifts the first time a notification arrives on
 * another device.
 */

import { request } from './client';
import type {
  NotificationReadResult,
  NotificationsResult,
} from './types';

export function getNotifications(
  token: string,
  query: { unread?: boolean; limit?: number } = {},
): Promise<NotificationsResult> {
  return request<NotificationsResult>('/notifications', {
    token,
    query: {
      unread: query.unread === true ? 1 : undefined,
      limit: query.limit,
    },
  });
}

export function markNotificationRead(
  token: string,
  notificationId: number,
): Promise<NotificationReadResult> {
  return request<NotificationReadResult>(`/notifications/${notificationId}/read`, {
    method: 'POST',
    token,
  });
}

export function markAllNotificationsRead(
  token: string,
): Promise<{ message: string; unread: number }> {
  return request<{ message: string; unread: number }>('/notifications/read-all', {
    method: 'POST',
    token,
  });
}
