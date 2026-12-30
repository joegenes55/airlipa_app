/**
 * The AirLipa API client.
 *
 * One module per part of the document so a screen can import the four functions it needs and a
 * reviewer can see the whole of one resource on one screen. `client.ts` holds the envelope and the
 * error shape; everything else is paths and types.
 *
 * Base URL lives in `client.ts` (`API_BASE_URL`) — 10.0.2.2 for the Android emulator, loopback for
 * the iOS simulator, and the computer's LAN IP for a physical phone.
 */

export {
  API_BASE_URL,
  ApiError,
  apiMessage,
  isApiCode,
  isApiError,
  request,
} from './client';
export type {
  ApiErrorCode,
  ApiErrorInit,
  FieldErrors,
  HttpMethod,
  QueryValue,
  RequestOptions,
} from './client';

export {
  loginAccount,
  logoutAccount,
  refreshDashboard,
  registerAccount,
  requestPasswordReset,
  resendEmailVerification,
  resetPassword,
  sessionFromRegister,
  updateProfile,
  verifyEmail,
} from './account';
export type { LoginDevice, ProfileInput, RegisterInput } from './account';

export { getIdentity, reviewIdentity, submitIdentity } from './identity';
export type { SubmitIdentityInput } from './identity';

export {
  getNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from './notifications';

export { getPreferences, updatePreferences } from './preferences';

export {
  getDevices,
  getSecurity,
  revokeDevice,
  setBiometrics,
  setPin,
  verifyPin,
} from './security';

export { addBeneficiary, deleteBeneficiary, getBeneficiaries } from './beneficiaries';

export { getCatalog, getFeeQuote } from './catalog';

export {
  createSandboxBillPayment,
  createSandboxDeposit,
  createSandboxTransfer,
  getTransaction,
  getTransactions,
} from './wallet';
export type { TransactionQuery, WalletActionResult } from './wallet';

export {
  acceptProtectedPayment,
  cancelProtectedPayment,
  createProtectedPayment,
  decideDispute,
  declineProtectedPayment,
  deliverProtectedPayment,
  dispatchProtectedPayment,
  disputeProtectedPayment,
  fundProtectedPayment,
  getProtectedPayment,
  getProtectedPaymentShare,
  listProtectedPayments,
  releaseProtectedPayment,
  withdrawDispute,
} from './protectedPayments';
export type {
  AcceptInput,
  DisputeInput,
  ProtectedPaymentQuery,
} from './protectedPayments';

export { getSupportMessages, sendSupportMessage } from './support';

export type * from './types';
