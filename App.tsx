import React, { ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  // `Dimensions` is already the name of an engine type, so the RN module comes in aliased.
  Dimensions as WindowDimensions,
  Image,
  Linking,
  Platform,
  Pressable,
  Share,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import House from 'lucide-react-native/icons/house';
import CreditCard from 'lucide-react-native/icons/credit-card';
import MessageCircle from 'lucide-react-native/icons/message-circle';
import User from 'lucide-react-native/icons/user';
import Bell from 'lucide-react-native/icons/bell';
import Eye from 'lucide-react-native/icons/eye';
import EyeOff from 'lucide-react-native/icons/eye-off';
import CircleArrowDown from 'lucide-react-native/icons/circle-arrow-down';
import CircleArrowUp from 'lucide-react-native/icons/circle-arrow-up';
import Send from 'lucide-react-native/icons/send';
import ReceiptText from 'lucide-react-native/icons/receipt-text';
import ShieldCheck from 'lucide-react-native/icons/shield-check';
import LayoutGrid from 'lucide-react-native/icons/layout-grid';
import Clock from 'lucide-react-native/icons/clock';
import Lock from 'lucide-react-native/icons/lock';
import SlidersHorizontal from 'lucide-react-native/icons/sliders-horizontal';
import Check from 'lucide-react-native/icons/check';
import ChevronRight from 'lucide-react-native/icons/chevron-right';
import X from 'lucide-react-native/icons/x';
import Wallet from 'lucide-react-native/icons/wallet';
import Sparkles from 'lucide-react-native/icons/sparkles';
import CircleQuestionMark from 'lucide-react-native/icons/circle-question-mark';
import ScrollText from 'lucide-react-native/icons/scroll-text';
import Share2 from 'lucide-react-native/icons/share-2';
import FileDown from 'lucide-react-native/icons/file-down';
import Landmark from 'lucide-react-native/icons/landmark';
import Smartphone from 'lucide-react-native/icons/smartphone';
import {
  SafeAreaProvider,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import BlobUtil from 'react-native-blob-util';
import {
  apiMessage,
  createSandboxBillPayment,
  createSandboxDeposit,
  createSandboxTransfer,
  getNotifications,
  isApiCode,
  loginAccount,
  logoutAccount,
  markAllNotificationsRead,
  markNotificationRead,
  registerAccount,
  sessionFromRegister,
  submitIdentity,
  updateProfile,
  verifyEmail,
  type ApiDashboard,
  type ApiNotification,
  type ApiTransaction,
  type IdentityStatus,
} from './src/api';
import { DISCLAIMERS, assertSharePayloadSafe, redactForOutbound } from './src/protectedPayment/share';
import {
  buildReceiptPdfBytes,
  receiptPdfFileName,
  type ReceiptPdfData,
} from './src/receiptPdf';
import { formatMsisdn, isTanzanianMobile } from './src/phone';
import {
  ProtectedPaymentEngine,
  createPilotDraft,
  envelope,
  buyerActor,
  sellerActor,
  financeOpsActor,
  webhookActor,
  schedulerActor,
  buildLaunchUri,
  describeSharedAgreement,
  encodeQrPng,
  shortLinkFor,
  BUYER,
} from './src/protectedPayment';
import type {
  AggregateState,
  ProtectedPayment,
  ShareChannel,
  ShareGrant,
  ShareScope,
} from './src/protectedPayment/types';

/**
 * Who is holding this token, for `GET /security/devices`.
 *
 * The API records the name and platform with the token so a stolen phone can be identified and cut
 * off by name. Naming it after the platform is crude but true — the device's own model string is not
 * available without another native dependency.
 */
function loginDevice() {
  return {
    name: Platform.OS === 'ios' ? 'AirLipa on iPhone' : 'AirLipa on Android',
    platform: Platform.OS,
  };
}

/**
 * `DD / MM / YYYY` (what the identity form collects) to the `YYYY-MM-DD` the API stores.
 *
 * Anything that does not parse is returned untouched rather than guessed: a 422 naming the field is
 * a better outcome than a birth date invented by a `||` fallback.
 */
function toIsoDate(value: string): string {
  const parts = value
    .replace(/\s/g, '')
    .split(/[/.-]/)
    .filter(part => part !== '');
  if (parts.length !== 3) {
    return value.trim();
  }
  const [day, month, year] = parts;
  const padded = (part: string) => part.padStart(2, '0');
  if (day === undefined || month === undefined || year === undefined || year.length !== 4) {
    return value.trim();
  }
  return `${year}-${padded(month)}-${padded(day)}`;
}

type Screen =
  | 'splash'
  | 'welcome'
  | 'register'
  | 'verify'
  | 'identity'
  | 'identity-review'
  | 'login'
  | 'recover'
  | 'code-sent'
  | 'home'
  | 'send-recipient'
  | 'send-amount'
  | 'send-review'
  | 'send-confirm'
  | 'send-receipt'
  | 'deposit-amount'
  | 'deposit-review'
  | 'deposit-confirm'
  | 'deposit-receipt'
  | 'bills'
  | 'bill-details'
  | 'bill-review'
  | 'bill-confirm'
  | 'bill-receipt'
  | 'government'
  | 'transactions'
  | 'transaction-detail'
  | 'more'
  | 'escrow'
  | 'escrow-create'
  | 'escrow-active'
  | 'escrow-dispute'
  | 'escrow-share'
  | 'escrow-verify'
  | 'security'
  | 'security-pin'
  | 'trusted-devices'
  | 'notifications'
  | 'profile'
  | 'personal-info'
  | 'wallet'
  | 'preferences'
  | 'language'
  | 'terms'
  | 'help';


type Transaction = {
  id: string;
  title: string;
  detail: string;
  amount: number;
  kind: 'sent' | 'received' | 'bill' | 'withdrawal' | 'deposit';
  status: string;
  date: string;
  /**
   * What the transfer cost, separate from `amount`. The recipient receives `amount`; the wallet loses
   * `amount + fee`, so the two must not be collapsed into one number - and a receipt may not print a
   * fee the ledger never recorded, which is why it is carried rather than recomputed.
   */
  fee?: number;
  /**
   * ISO instant the entry was recorded. `date` is what the list shows; it cannot be trusted to
   * place a point on a time axis, because 'Just now' is still 'Just now' at midnight.
   */
  at?: string;
};

const colors = {
  background: '#F6F7FC',
  surface: '#FFFFFF',
  blue: '#285DDA',
  blueDark: '#1C4FCE',
  blueSoft: '#EAF1FF',
  navy: '#17283D',
  muted: '#64748B',
  border: '#E2E8F0',
  green: '#178454',
  greenSoft: '#E7F7EF',
  red: '#B42318',
  redSoft: '#FFF0EE',
  amber: '#9A6700',
  amberSoft: '#FFF6E5',
  // Auth redesign tokens
  ink: '#0C1626',
  paper: '#FBFBF8',
  cream: '#F3F0E7',
  creamDeep: '#E9E3D4',
  clay: '#C96F3B',
  claySoft: '#F7E8DD',
  gold: '#D9A441',
  whiteSoft: 'rgba(255,255,255,0.72)',
  whiteFaint: 'rgba(255,255,255,0.55)',
  whiteHairline: 'rgba(255,255,255,0.28)',
  inkHairline: 'rgba(12,22,38,0.10)',
  scrim: 'rgba(6,12,22,0.42)',
  scrimDeep: 'rgba(6,12,22,0.78)',
};

const splashImages = [
  require('./assets/auth/splash_one.jpg'),
  require('./assets/auth/splash_two.jpg'),
];

const EMPTY_TRANSACTION: Transaction = {
  id: '',
  title: '',
  detail: '',
  amount: 0,
  kind: 'sent',
  status: '',
  date: '',
};

/**
 * How long a tap is acknowledged before its result replaces it.
 *
 * The point of the spinner is to answer "did my tap land?" while the answer is still being worked
 * out. Most commands are local today and would return inside one frame, so without this window the
 * spinner would never be painted and the screen would simply jump — the very doubt this removes. The
 * window is the same space a network round trip fills once a command talks to the API; when it does,
 * the request runs inside it rather than after it.
 */
const WORK_FEEDBACK_FLOOR_MS = 450;

function waitFor(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * One user action at a time, with a busy flag the button can draw.
 *
 * `run(key, work)` marks the action in flight, holds the flag long enough to be seen, then runs the
 * work. A second tap is ignored while the first is still running, so a double tap cannot send the
 * same command twice even though the first one's promise has not settled yet.
 */
function useWorkingAction(): {
  busy: string | null;
  run: (key: string, work: () => void | Promise<void>) => Promise<void>;
} {
  const [busy, setBusy] = useState<string | null>(null);
  const inFlight = useRef(false);
  const run = useCallback(async (key: string, work: () => void | Promise<void>) => {
    if (inFlight.current) {
      return;
    }
    inFlight.current = true;
    setBusy(key);
    try {
      // Draw the spinner first: the button the user pressed answers the tap before the screen
      // changes underneath it. An asynchronous command simply runs inside this window.
      await waitFor(WORK_FEEDBACK_FLOOR_MS);
      await work();
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  }, []);
  return { busy, run };
}

function App() {
  return (
    <SafeAreaProvider>
      <AppContent />
    </SafeAreaProvider>
  );
}

function AppContent() {
  const insets = useSafeAreaInsets();
  const [screen, setScreen] = useState<Screen>('splash');
  const [splashIndex, setSplashIndex] = useState(0);
  const [identityEntryScreen, setIdentityEntryScreen] = useState<Screen>('verify');
  const [code, setCode] = useState(['', '', '', '', '', '']);
  const [codeMessage, setCodeMessage] = useState('');
  const [codeTone, setCodeTone] = useState<'success' | 'error'>('error');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [registerPassword, setRegisterPassword] = useState('');
  const [registerConfirm, setRegisterConfirm] = useState('');
  const [registerError, setRegisterError] = useState('');
  const [loginMethod, setLoginMethod] = useState<'MOBILE' | 'EMAIL'>('MOBILE');
  const [loginError, setLoginError] = useState('');
  const [profileError, setProfileError] = useState('');
  const [recoveryMethod, setRecoveryMethod] = useState<'MOBILE' | 'EMAIL'>('MOBILE');
  const [fullName, setFullName] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [nationalId, setNationalId] = useState('');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [identityDocumentUploaded, setIdentityDocumentUploaded] = useState(false);
  const [identityError, setIdentityError] = useState('');
  /** What the API said about the submission: `PENDING`, or `VERIFIED` when auto-verification is on. */
  const [identityStatus, setIdentityStatus] = useState<IdentityStatus>('UNSUBMITTED');
  const [identityRejection, setIdentityRejection] = useState('');
  /**
   * The password just chosen at registration, held only long enough to sign in after the email code
   * is confirmed.
   *
   * `POST /register` returns no token — the account is not usable until the address is verified — so
   * the identity submission that follows needs a session from somewhere. Asking for the password a
   * second time on the same screen run would be the alternative, and that is worse.
   */
  const [pendingPassword, setPendingPassword] = useState('');
  const [showBalance, setShowBalance] = useState(true);
  const [balance, setBalance] = useState(0);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [selectedTransaction, setSelectedTransaction] =
    useState<Transaction>(EMPTY_TRANSACTION);
  const [apiToken, setApiToken] = useState<string | null>(null);
  const [apiBusy, setApiBusy] = useState(false);
  /**
   * The send flow's destination. One screen, two shapes: a mobile wallet is reached by MSISDN and a
   * bank account by number, so the fields under the tabs change but the recipient's name does not.
   *
   * Everything starts empty on purpose. A prefilled 'Asha Mushi / NMB Bank' looks like a form that is
   * already half-sent, which is the wrong feeling for the one screen where a wrong digit costs money.
   */
  const [transferChannel, setTransferChannel] = useState<TransferChannel>('mobile');
  const [transferRecipient, setTransferRecipient] = useState('');
  const [transferProviderKey, setTransferProviderKey] = useState<DepositProviderKey | null>(null);
  /** Per-operator again, for the same reason the top-up keeps four inboxes apart. */
  const [transferNumbers, setTransferNumbers] = useState<
    Partial<Record<DepositProviderKey, string>>
  >({});
  const [transferBankKey, setTransferBankKey] = useState<TransferBankKey | null>(null);
  const [transferAccount, setTransferAccount] = useState('');
  const [transferError, setTransferError] = useState('');
  const [transferAmount, setTransferAmount] = useState('75000');
  /** Sandbox-only confirmation digits; the API does not send or validate an OTP. */
  const [transferOtp, setTransferOtp] = useState(['', '', '', '', '', '']);
  const [transferOtpMessage, setTransferOtpMessage] = useState('');
  const [depositAmount, setDepositAmount] = useState('50000');
  // Starts empty on purpose: the four providers are tap-to-select, so there is no sensible default
  // to pre-type, and a pre-selected one would be a guess about where the user's money lives.
  const [depositProviderKey, setDepositProviderKey] = useState<DepositProviderKey | null>(null);
  /**
   * One number per provider, not one shared box: these run on four different networks, so the number
   * that reaches an M-PESA wallet is not the one that reaches HaloPesa. Switching away and back must
   * not make the user retype it.
   */
  const [providerNumbers, setProviderNumbers] = useState<
    Partial<Record<DepositProviderKey, string>>
  >({});
  const [depositError, setDepositError] = useState('');
  /** Sandbox-only confirmation digits; no provider or SMS service is contacted. */
  const [depositOtp, setDepositOtp] = useState(['', '', '', '', '', '']);
  const [depositOtpMessage, setDepositOtpMessage] = useState('');
  /**
   * Where the last receipt PDF went, or why it did not. One string rather than a flag pair because
   * the screen shows exactly one line under the buttons.
   */
  const [receiptNotice, setReceiptNotice] = useState('');
  const [receiptSaving, setReceiptSaving] = useState(false);
  const [receiptSharing, setReceiptSharing] = useState(false);
  const [billProvider, setBillProvider] = useState('TANESCO - Electricity (LUKU)');
  const [billReference, setBillReference] = useState('0420 6812');
  const [billAmount, setBillAmount] = useState('20000');
  const [billError, setBillError] = useState('');
  const [controlNumber, setControlNumber] = useState('');
  const [billOrigin, setBillOrigin] = useState<'bills' | 'government'>('bills');
  const [transactionFilter, setTransactionFilter] = useState('All');
  /**
   * The bell's contents, as the server holds them.
   *
   * The screen used to carry three invented rows and clear them locally on "Mark all read". A read
   * flag the server does not know about is a badge that comes back the next time the API answers,
   * so the count is only ever what `/notifications` returned.
   */
  const [notifications, setNotifications] = useState<ApiNotification[]>([]);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [notificationsBusy, setNotificationsBusy] = useState(false);
  const [notificationsError, setNotificationsError] = useState('');
  const [biometricsEnabled, setBiometricsEnabled] = useState(true);
  const [newPin, setNewPin] = useState('');
  const [selectedLanguage, setSelectedLanguage] = useState('English');
  const [escrowName, setEscrowName] = useState('Refurbished laptop, 16GB / 512GB');
  const [escrowCounterparty, setEscrowCounterparty] = useState('Amina Juma');
  const [escrowAmount, setEscrowAmount] = useState('620000');
  const [escrowTerms, setEscrowTerms] = useState(
    'Release payment after the item has been received and inspected.',
  );
  const [disputeReason, setDisputeReason] = useState('NOT_AS_DESCRIBED');
  const [disputeDetail, setDisputeDetail] = useState('');
  const [engineMessage, setEngineMessage] = useState('');
  const [activePpId, setActivePpId] = useState<string | null>(null);
  const [previewToken, setPreviewToken] = useState('');
  /** Courier reference the seller types on the shared link before marking an order delivered. */
  const [courierRef, setCourierRef] = useState('');
  const [shareSheet, setShareSheet] = useState<ShareSheetState>({
    channel: 'QR',
    ttlSeconds: 86_400,
    scope: 'VIEW_AND_FULFIL',
    language: 'en',
    issued: null,
    note: '',
  });
  /**
   * The engine owns all protected-payment truth. React only re-renders when the
   * aggregate version changes, so no screen can cache a stale balance (§6.6.3).
   */
  const [, setPpTick] = useState(0);
  const engine = useMemo(() => new ProtectedPaymentEngine(), []);
  const bump = () => setPpTick(tick => tick + 1);
  const activePp = activePpId === null ? undefined : engine.get(activePpId);

  /**
   * Rejections are written for the log, not for a customer: they cite the section of the
   * architecture document that produced the rule. The engine keeps those references because they are
   * what an auditor needs; the screen strips them, so a buyer who hits a blocked release reads a
   * sentence rather than a citation.
   */
  const customerCopy = (message: string) =>
    message
      .replace(/\s*\(\s*(?:§|UC-|PD-|FR-|NOTIF-)[^)]*\)/g, '')
      .replace(/\s+/g, ' ')
      .trim();

  /**
   * The action in flight, if any. One at a time: a second tap is ignored while an action is still
   * running, which is the same rule the buttons enforce by disabling themselves.
   */
  const working = useWorkingAction();

  /** Give a button its work and the busy state that goes with it. */
  const workingOn = (key: string, work: () => void) => ({
    busy: working.busy === key,
    onPress: () => {
      working.run(key, work);
    },
  });

  /** Every action funnels through the command pipeline and surfaces the rejection. */
  const runPp = (label: string, outcome: { ok: boolean; rejection?: { message?: string } }) => {
    if (!outcome.ok) {
      setEngineMessage(
        customerCopy(outcome.rejection?.message ?? `${label} was rejected.`),
      );
    } else {
      setEngineMessage('');
    }
    bump();
    return outcome.ok;
  };

  /**
   * Open the share sheet on the scope that lets the seller act.
   *
   * The buyer's side of an agreement is the money; the seller's side is accepting, dispatching and
   * adding courier details, and they do it from the link rather than from a button on someone else's
   * screen. Every entry point that is about "send this to the seller" therefore starts on that
   * scope, and the sheet still lets the buyer narrow it to read-only.
   */
  const openAgreementShare = (scope: ShareScope = 'VIEW_AND_FULFIL') => {
    setShareSheet(current => ({ ...current, scope, issued: null, note: '' }));
    setScreen('escrow-share');
  };

  /**
   * The buyer's payment, start to finish.
   *
   * Two engine commands, one tap: ask the licensed partner to collect, then record the result they
   * send back. Splitting that across a funding screen and a confirmation screen only made the buyer
   * press the same button twice for one intent.
   */
  const payIntoEscrow = (payment: ProtectedPayment) => {
    if (
      !runPp(
        'initiate funding',
        engine.markFundingInitiated({
          ...envelope(payment, buyerActor, 'buyer pays via licensed partner'),
          intentId: `INT-${payment.humanReference}`,
        }),
      )
    ) {
      return;
    }
    const fresh = engine.get(payment.escrowId)!;
    runPp(
      'confirm funding',
      engine.confirmFunding({
        envelope: envelope(fresh, webhookActor, 'provider webhook'),
        providerReference: `PRV-${payment.humanReference}`,
        providerEventId: `PEV-${payment.humanReference}`,
        authenticated: true,
        amount: payment.terms.requiredAmount,
        currency: 'TZS',
        payerReference: BUYER.partyId,
        providerStatus: 'SUCCESS',
      }),
    );
  };

  useEffect(() => {
    if (screen !== 'splash') {
      return;
    }
    const timer = setInterval(() => {
      setSplashIndex(index => (index + 1) % splashImages.length);
    }, 3200);
    return () => clearInterval(timer);
  }, [screen]);

  const applyDashboard = (dashboard: ApiDashboard) => {
    setFullName(dashboard.user.name);
    setEmail(dashboard.user.email);
    setPhoneNumber(dashboard.user.phone ?? '');
    setBalance(dashboard.wallet.balance);
    setTransactions(dashboard.transactions);
    if (dashboard.transactions.length > 0) {
      setSelectedTransaction(dashboard.transactions[0]);
    }
  };

  const handleRegister = async () => {
    if (apiBusy) {
      return;
    }
    if (fullName.trim() === '') {
      setRegisterError('Enter your full name to continue.');
      return;
    }
    if (!isTanzanianMobile(phoneNumber)) {
      setRegisterError(
        'Enter a Tanzanian mobile number, e.g. 0713 004 551 or +255 713 004 551.',
      );
      return;
    }
    if (!email.includes('@')) {
      setRegisterError('Enter a valid email address.');
      return;
    }
    if (registerPassword.length < 8) {
      setRegisterError('Your password needs at least 8 characters.');
      return;
    }
    if (registerPassword !== registerConfirm) {
      setRegisterError('Passwords do not match. Try again.');
      return;
    }

    setRegisterError('');
    setApiBusy(true);
    try {
      const result = await registerAccount({
        name: fullName.trim(),
        email: email.trim(),
        phone: formatMsisdn(phoneNumber).replace(/\s/g, ''),
        password: registerPassword,
        password_confirmation: registerConfirm,
      });
      /*
       * The documented answer is a single message: the API will not say whether the address was
       * already taken, and it hands back no token. A deployment that also returns a session is
       * still honoured, because the alternative — throwing the token away — would sign the person
       * out of the account they just created.
       */
      const session = sessionFromRegister(result);
      if (session !== null) {
        setApiToken(session.token);
        applyDashboard(session);
      } else {
        setPendingPassword(registerPassword);
      }
      setPassword('');
      setRegisterPassword('');
      setRegisterConfirm('');
      setCode(['', '', '', '', '', '']);
      setPhoneNumber(formatMsisdn(phoneNumber));
      setScreen('verify');
    } catch (error) {
      setRegisterError(
        error instanceof Error ? error.message : 'Account creation failed. Try again.',
      );
    } finally {
      setApiBusy(false);
    }
  };

  const handleLogin = async () => {
    if (apiBusy) {
      return;
    }
    if (loginMethod === 'MOBILE' && !isTanzanianMobile(phoneNumber)) {
      setLoginError('Enter the mobile number on your account, e.g. 0713 004 551.');
      return;
    }
    if (loginMethod === 'EMAIL' && !email.includes('@')) {
      setLoginError('Enter a valid email address.');
      return;
    }
    if (password.length < 8) {
      setLoginError('Enter your password (at least 8 characters).');
      return;
    }

    setLoginError('');
    setApiBusy(true);
    try {
      const identifier =
        loginMethod === 'MOBILE'
          ? formatMsisdn(phoneNumber).replace(/\s/g, '')
          : email.trim();
      const result = await loginAccount(identifier, password, loginDevice());
      setApiToken(result.token);
      applyDashboard(result);
      setPassword('');
      setScreen('home');
    } catch (error) {
      /*
       * An unverified account is not a wrong password, and saying so is the difference between a
       * person resetting the password they still remember and one confirming their email. The API
       * marks it with its own code; everything else stays on the login screen.
       */
      if (isApiCode(error, 'email_not_verified')) {
        setLoginError(apiMessage(error, 'Verify your email address before logging in.'));
        setCodeTone('error');
        setCodeMessage('');
        setScreen('verify');
        return;
      }
      setLoginError(apiMessage(error, 'Login failed. Try again.'));
    } finally {
      setApiBusy(false);
    }
  };

  /**
   * Confirm the emailed code, then sign in.
   *
   * The code is checked by the API — the screen used to accept any six digits and believe itself.
   * Because registration leaves no session behind, a successful check signs in with the password
   * just chosen: without that the next screen (identity) has no token to submit with.
   */
  const handleVerifyAccount = async () => {
    if (apiBusy) {
      return;
    }
    if (!code.every(Boolean)) {
      setCodeTone('error');
      setCodeMessage('Enter the 6-digit code to continue.');
      return;
    }
    if (!email.includes('@')) {
      setCodeTone('error');
      setCodeMessage('Go back and enter the email address on the account.');
      return;
    }

    setApiBusy(true);
    try {
      await verifyEmail(email.trim(), code.join(''));
      if (pendingPassword !== '') {
        const session = await loginAccount(email.trim(), pendingPassword, loginDevice());
        setApiToken(session.token);
        applyDashboard(session);
        setPendingPassword('');
      }
      setCodeTone('success');
      setCodeMessage('Email verified.');
      setIdentityEntryScreen('verify');
      setScreen('identity');
    } catch (error) {
      setCodeTone('error');
      setCodeMessage(apiMessage(error, 'That code could not be verified. Try again.'));
    } finally {
      setApiBusy(false);
    }
  };

  /**
   * Send the identity document for review.
   *
   * This is the gate in front of protected payments, so a rejection has to be actionable: the API
   * answers `422 IDENTITY_REQUIRED` or a plain 422 with field errors, and both are shown where the
   * form is rather than on a screen the person has already navigated away from.
   */
  const handleSubmitIdentity = async () => {
    if (apiBusy) {
      return;
    }
    if (apiToken === null) {
      setIdentityError('Your session has ended. Verify your email again, then log in.');
      return;
    }
    if (fullName.trim() === '' || nationalId.trim() === '' || dateOfBirth.trim() === '') {
      setIdentityError('Enter your full name, date of birth and ID number.');
      return;
    }

    setIdentityError('');
    setApiBusy(true);
    try {
      const { identity } = await submitIdentity(apiToken, {
        full_name: fullName.trim(),
        national_id: nationalId.replace(/\s/g, ''),
        date_of_birth: toIsoDate(dateOfBirth),
        document_type: 'NATIONAL_ID',
        document_reference: identityDocumentUploaded ? 'UPLOADED-DOCUMENT' : undefined,
      });
      setIdentityStatus(identity.status);
      setIdentityRejection(identity.rejection_reason ?? '');
      setScreen('identity-review');
    } catch (error) {
      if (isApiCode(error, 'IDENTITY_ALREADY_VERIFIED')) {
        setIdentityStatus('VERIFIED');
        setIdentityRejection('');
        setScreen('identity-review');
        return;
      }
      setIdentityError(apiMessage(error, 'Your details could not be submitted. Try again.'));
    } finally {
      setApiBusy(false);
    }
  };

  /**
   * Leave the identity run for the login screen, revoking the token it borrowed.
   *
   * The session exists so the submission has an owner; it is not the session the person will use,
   * and leaving it live would put a second device in the trusted list for every new account.
   */
  const endIdentitySession = async () => {
    const token = apiToken;
    setApiToken(null);
    setPendingPassword('');
    setScreen('login');
    if (token !== null) {
      try {
        await logoutAccount(token);
      } catch {
        // The token expires on its own; failing to revoke it must not block the sign-in screen.
      }
    }
  };

  /**
   * The bell, loaded from the API each time the screen opens.
   *
   * Re-fetching on entry is deliberate: notifications are written by the server when something
   * happens elsewhere (money protected, an agreement accepted), so a list fetched once at sign-in
   * would be stale for the rest of the session.
   */
  useEffect(() => {
    const token = apiToken;
    if (screen !== 'notifications' || token === null) {
      return;
    }
    let cancelled = false;
    const load = async () => {
      setNotificationsBusy(true);
      try {
        const result = await getNotifications(token);
        if (cancelled) {
          return;
        }
        setNotifications(result.notifications);
        setUnreadNotifications(result.unread);
        setNotificationsError('');
      } catch (error) {
        if (!cancelled) {
          setNotificationsError(apiMessage(error, 'Could not load your notifications.'));
        }
      } finally {
        if (!cancelled) {
          setNotificationsBusy(false);
        }
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [screen, apiToken]);

  const handleReadNotification = async (notification: ApiNotification) => {
    if (apiToken === null || notification.read) {
      return;
    }
    try {
      const result = await markNotificationRead(apiToken, notification.id);
      setNotifications(current =>
        current.map(item =>
          item.id === result.notification.id ? result.notification : item,
        ),
      );
      setUnreadNotifications(result.unread);
      setNotificationsError('');
    } catch (error) {
      setNotificationsError(
        apiMessage(error, 'That notification could not be marked as read.'),
      );
    }
  };

  const handleMarkAllNotificationsRead = async () => {
    if (apiToken === null || notificationsBusy) {
      return;
    }
    setNotificationsBusy(true);
    try {
      const result = await markAllNotificationsRead(apiToken);
      setNotifications(current => current.map(item => ({ ...item, read: true })));
      setUnreadNotifications(result.unread);
      setNotificationsError('');
    } catch (error) {
      setNotificationsError(apiMessage(error, 'Could not mark them all as read.'));
    } finally {
      setNotificationsBusy(false);
    }
  };

  const submitWalletAction = async (
    action: (
      token: string,
    ) => Promise<{
      transaction: ApiTransaction;
      wallet: { balance: number; currency: 'TZS' };
    }>,
    receiptScreen: Screen,
    reportError: (message: string) => void,
  ) => {
    if (apiToken === null) {
      reportError('Your session has ended. Log in again before continuing.');
      setScreen('login');
      return;
    }
    if (apiBusy) {
      return;
    }

    setApiBusy(true);
    try {
      const result = await action(apiToken);
      setBalance(result.wallet.balance);
      setTransactions(current => [result.transaction, ...current]);
      setSelectedTransaction(result.transaction);
      reportError('');
      setScreen(receiptScreen);
    } catch (error) {
      reportError(
        error instanceof Error ? error.message : 'The sandbox payment could not be recorded.',
      );
    } finally {
      setApiBusy(false);
    }
  };

  const handleLogout = async () => {
    const token = apiToken;
    setApiToken(null);
    setTransactions([]);
    setBalance(0);
    setPassword('');
    setScreen('login');

    if (token !== null) {
      try {
        await logoutAccount(token);
      } catch (error) {
        setLoginError(
          `Signed out on this device, but server token revocation failed: ${
            error instanceof Error ? error.message : 'unknown API error'
          }`,
        );
      }
    }
  };

  const handleUpdateProfile = async () => {
    if (apiToken === null) {
      setProfileError('Your session has ended. Log in again before changing your profile.');
      return;
    }
    if (fullName.trim() === '' || !email.includes('@') || !isTanzanianMobile(phoneNumber)) {
      setProfileError('Enter your name, a valid email address, and a Tanzanian mobile number.');
      return;
    }

    setProfileError('');
    setApiBusy(true);
    try {
      const result = await updateProfile(apiToken, {
        name: fullName.trim(),
        email: email.trim(),
        phone: formatMsisdn(phoneNumber).replace(/\s/g, ''),
      });
      setFullName(result.user.name);
      setEmail(result.user.email);
      setPhoneNumber(
        result.user.phone === null ? '' : formatMsisdn(result.user.phone),
      );
      setScreen('profile');
    } catch (error) {
      setProfileError(
        error instanceof Error ? error.message : 'Profile update failed. Try again.',
      );
    } finally {
      setApiBusy(false);
    }
  };

  const goBack = () => {
    const previous: Partial<Record<Screen, Screen>> = {
      verify: 'register',
      register: 'welcome',
      identity: 'verify',
      'identity-review': 'identity',
      login: 'welcome',
      recover: 'login',
      'code-sent': 'recover',
      'send-recipient': 'home',
      'send-amount': 'send-recipient',
      'send-review': 'send-amount',
      'send-confirm': 'send-review',
      'send-receipt': 'home',
      'deposit-amount': 'home',
      'deposit-review': 'deposit-amount',
      'deposit-confirm': 'deposit-review',
      'deposit-receipt': 'home',
      'bill-details': 'bills',
      'bill-review': billOrigin === 'government' ? 'government' : 'bill-details',
      'bill-confirm': 'bill-review',
      'bill-receipt': billOrigin === 'government' ? 'government' : 'bills',
      government: 'bills',
      transactions: 'home',
      'transaction-detail': 'transactions',
      more: 'home',
      escrow: 'home',
      'escrow-create': 'escrow',
      'escrow-active': 'escrow',
      'escrow-dispute': 'escrow-active',
      'escrow-share': 'escrow-active',
      'escrow-verify': 'escrow-share',
      security: 'profile',
      'security-pin': 'security',
      'trusted-devices': 'security',
      notifications: 'home',
      profile: 'home',
      'personal-info': 'profile',
      wallet: 'profile',
      preferences: 'profile',
      language: 'preferences',
      terms: 'profile',
      help: 'profile',
    };
    setScreen(previous[screen] ?? 'home');
  };

  /**
   * Open the send form already filled with a saved beneficiary.
   *
   * Passing null is 'Add a beneficiary': the form must arrive empty, because a half-filled destination
   * is the version of a prefilled form that gets sent by accident.
   */
  const startBeneficiary = (
    channel: TransferChannel | null,
    name: string,
    destination: {
      providerKey?: DepositProviderKey;
      number?: string;
      bankKey?: TransferBankKey;
      account?: string;
    },
  ) => {
    const next = channel ?? 'mobile';
    setTransferChannel(next);
    setTransferRecipient(name);
    setTransferProviderKey(channel === 'mobile' ? destination.providerKey ?? null : null);
    setTransferNumbers(
      channel === 'mobile' && destination.providerKey && destination.number
        ? { [destination.providerKey]: destination.number }
        : {},
    );
    setTransferBankKey(channel === 'bank' ? destination.bankKey ?? null : null);
    setTransferAccount(channel === 'bank' ? destination.account ?? '' : '');
    setTransferError('');
    setTransferOtp(['', '', '', '', '', '']);
    setTransferOtpMessage('');
    setScreen('send-recipient');
  };

  const amountText = (value: string) =>
    Number(value.replace(/\D/g, '') || '0').toLocaleString('en-US');

  const page = (
    title: string,
    children: ReactNode,
    options: {
      subtitle?: string;
      onBack?: () => void;
      trailing?: ReactNode;
    } = {},
  ) => (
    <Page
      title={title}
      subtitle={options.subtitle}
      onBack={options.onBack}
      trailing={options.trailing}>
      {children}
    </Page>
  );

  // Resolved once, because three deposit screens all need it: the picker, the review row and the
  // ledger entry must agree on which provider the money came from.
  const depositProvider = DEPOSIT_PROVIDERS.find(item => item.key === depositProviderKey) ?? null;
  const depositNumber = depositProvider !== null ? providerNumbers[depositProvider.key] ?? '' : '';
  const transferProvider = DEPOSIT_PROVIDERS.find(item => item.key === transferProviderKey) ?? null;
  const transferBank = TRANSFER_BANKS.find(item => item.key === transferBankKey) ?? null;
  const transferNumber =
    transferProvider !== null ? transferNumbers[transferProvider.key] ?? '' : '';
  const transferAmountValue = Number(transferAmount.replace(/\D/g, '')) || 0;
  const transferFeeValue = transferFee(transferChannel, transferAmountValue);
  const transferTotal = transferAmountValue + transferFeeValue;
  const billAmountValue = Number(billAmount.replace(/\D/g, '')) || 0;
  /** True once the destination is complete enough to show back to the user as a chip. */
  const destinationReady =
    transferChannel === 'mobile'
      ? transferProvider !== null && transferNumber.trim() !== ''
      : transferBank !== null && transferAccount.trim() !== '';

  /**
   * Write the receipt to the device as a PDF, then hand it to whatever opens PDFs.
   *
   * react-native-blob-util is the only way to get bytes onto a phone: React Native core has no file
   * system. The file goes to the app's own documents directory, which needs no runtime permission on
   * either platform and is what iOS' Files provider and Android's app storage both surface. Opening
   * the result is a separate step and a separate failure: a device with no PDF viewer still has the
   * file, so only the write decides the message.
   */
  const downloadReceiptPdf = async (transaction: Transaction, title: string) => {
    setReceiptSaving(true);
    setReceiptNotice('');
    const fileName = receiptPdfFileName(transaction.id);
    try {
      const directory = BlobUtil.fs.dirs.DocumentDir;
      const path = `${directory === '' ? '.' : directory.replace(/\/$/, '')}/${fileName}`;
      await BlobUtil.fs.writeFile(path, buildReceiptPdfBytes(receiptPdfData(transaction, title)), 'ascii');
      setReceiptNotice(`${fileName} saved to your files`);
      await BlobUtil.open.file(path, { mime: 'application/pdf' }).catch(() => {
        // Rejected two ways, and neither one is a failed download: nothing on the device claims
        // application/pdf, or the user backed out of the sheet. The file is written either way, so
        // the message above stays true and this stays silent.
      });
    } catch {
      setReceiptNotice(`The PDF could not be saved. Share can still send the receipt as text.`);
    } finally {
      setReceiptSaving(false);
    }
  };

  /**
   * Share the receipt as the PDF document, with the text form only as a fallback — the same artefact
   * Download writes, because a receipt someone forwards is evidence they want to keep. The file goes
   * to the cache directory: it is a transient payload for the sheet, not something to file.
   *
   * The two failure modes stay apart: a failed *write* means there is no document to attach, so the
   * text receipt goes instead; a rejected *chooser* is the user backing out (or a device with nothing
   * that takes a PDF), and answering that with a second, unasked-for share would be wrong.
   */
  const shareReceipt = async (transaction: Transaction, title: string) => {
    if (receiptSharing) {
      return;
    }
    setReceiptSharing(true);
    const fileName = receiptPdfFileName(transaction.id);
    const directory =
      BlobUtil.fs.dirs.CacheDir === '' ? BlobUtil.fs.dirs.DocumentDir : BlobUtil.fs.dirs.CacheDir;
    const path = `${directory.replace(/\/$/, '')}/${fileName}`;
    try {
      await BlobUtil.fs.writeFile(
        path,
        buildReceiptPdfBytes(receiptPdfData(transaction, title)),
        'ascii',
      );
    } catch {
      setReceiptNotice('The PDF could not be prepared, so the receipt was shared as text.');
      await Share.share({
        title: 'AirLipa payment receipt',
        message: receiptShareText(transaction, title),
      }).catch(() => {
        // Nothing can take the sheet on this platform; the notice already explains the state.
      });
      setReceiptSharing(false);
      return;
    }
    await BlobUtil.open.chooser(path, { mime: 'application/pdf', title: 'Share receipt' }).catch(
      () => {
        setReceiptNotice(`${fileName} is ready whenever you want to share it.`);
      },
    );
    setReceiptSharing(false);
  };

  const receiptActions = {
    // Async rather than a floating call: the handler already swallows its own failures, and this keeps
    // the promise chained instead of using the void operator the linter objects to.
    download: async (transaction: Transaction, title: string) =>
      downloadReceiptPdf(transaction, title),
    share: async (transaction: Transaction, title: string) => shareReceipt(transaction, title),
    notice: receiptNotice,
    saving: receiptSaving,
    sharing: receiptSharing,
    notify: (message: string) => setReceiptNotice(message),
  };

  let content: ReactNode;

  if (screen === 'splash') {
    content = (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Continue to AirLipa"
        onPress={() => setScreen('welcome')}
        style={styles.splash}>
        <Image
          source={splashImages[splashIndex]}
          style={styles.splashImage}
          resizeMode="cover"
        />
        <Scrim />
        <View style={[styles.splashTop, { paddingTop: insets.top + 20 }]}>
          <Text style={styles.splashWordmark}>AirLipa</Text>
          <Text style={styles.splashEdition}>DAR ES SALAAM — TANZANIA</Text>
        </View>
        <View
          style={[
            styles.splashBottom,
            { paddingBottom: Math.max(insets.bottom + 24, 44) },
          ]}>
          <View style={styles.splashDots}>
            {splashImages.map((_, index) => (
              <View
                key={index}
                style={[
                  styles.splashDot,
                  index === splashIndex && styles.splashDotActive,
                ]}
              />
            ))}
          </View>
          <Text style={styles.splashHeadline}>Money that moves with you.</Text>
          <Text style={styles.splashTagline}>
            Send, pay and save — across Tanzania and beyond.
          </Text>
          <Text style={styles.splashHint}>Tap to continue</Text>
        </View>
      </Pressable>
    );
  } else if (screen === 'welcome') {
    content = (
      <View style={styles.welcome}>
        <View style={styles.welcomePhoto}>
          <Image
            source={splashImages[1]}
            style={styles.welcomeImage}
            resizeMode="cover"
          />
          <View style={styles.welcomePhotoScrim} />
          <View
            style={[styles.welcomePhotoTop, { paddingTop: insets.top + 18 }]}>
            <Text style={styles.splashWordmark}>AirLipa</Text>
            <Text style={styles.splashEdition}>EST. DAR ES SALAAM</Text>
          </View>
        </View>
        <View
          style={[
            styles.welcomePanel,
            { paddingBottom: Math.max(insets.bottom + 16, 28) },
          ]}>
          <Text style={styles.kicker}>WELCOME TO AIRLIPA</Text>
          <Text style={styles.authHeadline}>Your money, made simple.</Text>
          <Text style={styles.authSub}>
            Send money home, pay bills and keep your wallet safe — all in one
            place.
          </Text>
          <AuthPrimaryButton
            title="Create an account"
            onPress={() => setScreen('register')}
          />
          <AuthGhostButton
            title="I already have an account"
            onPress={() => setScreen('login')}
          />
          <Text style={styles.finePrint}>
            By continuing you agree to our Terms and Privacy Policy.
          </Text>
        </View>
      </View>
    );
  } else if (screen === 'register') {
    content = (
      <AuthShell onBack={() => setScreen('welcome')} step="01 — 03">
        <Text style={styles.kicker}>CREATE YOUR ACCOUNT</Text>
        <Text style={styles.authHeadline}>Your mobile, then your email</Text>
        <Text style={styles.authSub}>
          Your mobile number and email identify your AirLipa sandbox account.
        </Text>
        <AuthField
          label="Full name"
          value={fullName}
          onChangeText={setFullName}
          placeholder="e.g. Neema Joseph"
        />
        <AuthField
          label="Mobile number"
          value={phoneNumber}
          onChangeText={value => {
            setPhoneNumber(value);
            if (registerError !== '') {
              setRegisterError('');
            }
          }}
          placeholder="0754 000 111"
          keyboardType="phone-pad"
        />
        {phoneNumber.trim() !== '' && (
          <Text style={styles.authFieldHint}>
            {isTanzanianMobile(phoneNumber)
              ? 'Saved as ' + formatMsisdn(phoneNumber)
              : 'Not a Tanzanian mobile number yet'}
          </Text>
        )}
        <AuthField
          label="Email address"
          value={email}
          onChangeText={setEmail}
          placeholder="name@example.com"
          keyboardType="email-address"
          autoCapitalize="none"
        />
        <AuthField
          label="Password"
          value={registerPassword}
          onChangeText={setRegisterPassword}
          placeholder="At least 8 characters"
          secureTextEntry
        />
        <AuthField
          label="Confirm password"
          value={registerConfirm}
          onChangeText={setRegisterConfirm}
          placeholder="Repeat your password"
          secureTextEntry
        />
        {registerError !== '' && (
          <Text accessibilityRole="alert" style={styles.errorMessage}>
            {registerError}
          </Text>
        )}
        <AuthPrimaryButton
          title="Create account"
          busy={apiBusy}
          onPress={() => void handleRegister()}
        />
        <View style={styles.authSwitch}>
          <Text style={styles.authSwitchText}>Already have an account? </Text>
          <AuthLink title="Log in" onPress={() => setScreen('login')} />
        </View>
      </AuthShell>
    );
  } else if (screen === 'verify') {
    content = (
      <AuthShell onBack={goBack} step="02 — 03">
        <Text style={styles.kicker}>ACCOUNT VERIFICATION</Text>
        <Text style={styles.authHeadline}>Sandbox verification</Text>
        <Text style={styles.authSub}>
          Sandbox account only: no SMS or email is sent. Enter any 6 digits to continue.
        </Text>
        <View style={styles.codeRow}>
          {code.map((digit, index) => (
            <TextInput
              key={index}
              accessibilityLabel={`Verification code digit ${index + 1}`}
              keyboardType="number-pad"
              maxLength={1}
              onChangeText={value => {
                const next = value.replace(/[^0-9]/g, '').slice(-1);
                setCode(current =>
                  current.map((item, itemIndex) =>
                    itemIndex === index ? next : item,
                  ),
                );
                setCodeMessage('');
              }}
              style={styles.authCodeInput}
              value={digit}
            />
          ))}
        </View>
        {codeMessage !== '' && (
          <Text
            accessibilityRole="alert"
            style={
              codeTone === 'success' ? styles.successMessage : styles.errorMessage
            }>
            {codeMessage}
          </Text>
        )}
        <AuthPrimaryButton
          title="Verify account"
          busy={apiBusy}
          onPress={() => handleVerifyAccount()}
        />
        <AuthLink
          title="Clear code fields"
          onPress={() => {
            setCode(['', '', '', '', '', '']);
            setCodeTone('error');
            setCodeMessage('Sandbox mode does not send verification codes.');
          }}
        />
        <AuthNote
          title="About verification"
          message="Verification is simulated in this sandbox. Enter any six digits; no message is sent."
        />
      </AuthShell>
    );
  } else if (screen === 'login') {
    content = (
      <AuthShell onBack={goBack}>
        <Text style={styles.kicker}>WELCOME BACK</Text>
        <Text style={styles.authHeadline}>Log in to AirLipa</Text>
        <Text style={styles.authSub}>
          Use whichever detail you remember. Both reach the same account.
        </Text>

        <Text style={styles.authMethodCaption}>SIGN IN WITH</Text>
        <View style={styles.authMethodRow}>
          <AuthMethodTab
            active={loginMethod === 'MOBILE'}
            label="Mobile"
            onSelect={() => {
              setLoginMethod('MOBILE');
              setLoginError('');
            }}
          />
          <View style={styles.authMethodDivider} />
          <AuthMethodTab
            active={loginMethod === 'EMAIL'}
            label="Email"
            onSelect={() => {
              setLoginMethod('EMAIL');
              setLoginError('');
            }}
          />
        </View>

        {loginMethod === 'MOBILE' ? (
          <>
            <AuthField
              label="Mobile number"
              value={phoneNumber}
              onChangeText={value => {
                setPhoneNumber(value);
                setLoginError('');
              }}
              placeholder="0754 000 111"
              keyboardType="phone-pad"
            />
            {isTanzanianMobile(phoneNumber) && (
              <Text style={styles.authFieldHint}>
                Recognised as {formatMsisdn(phoneNumber)}
              </Text>
            )}
          </>
        ) : (
          <AuthField
            label="Email address"
            value={email}
            onChangeText={value => {
              setEmail(value);
              setLoginError('');
            }}
            placeholder="name@example.com"
            keyboardType="email-address"
            autoCapitalize="none"
          />
        )}
        <AuthField
          label="Password"
          value={password}
          onChangeText={value => {
            setPassword(value);
            setLoginError('');
          }}
          placeholder="Enter your password"
          secureTextEntry
        />
        {loginError !== '' && (
          <Text accessibilityRole="alert" style={styles.errorMessage}>
            {loginError}
          </Text>
        )}
        <AuthPrimaryButton title="Log in" busy={apiBusy} onPress={() => void handleLogin()} />
        <AuthLink
          title="Forgot password?"
          onPress={() => {
            setLoginError('');
            setScreen('recover');
          }}
        />
        <View style={styles.authSwitch}>
          <Text style={styles.authSwitchText}>New to AirLipa? </Text>
          <AuthLink title="Create an account" onPress={() => setScreen('register')} />
        </View>
      </AuthShell>
    );
  } else if (screen === 'identity') {
    content = (
      <AuthShell onBack={() => setScreen(identityEntryScreen)} step="03 — 03">
        <Text style={styles.kicker}>IDENTITY VERIFICATION</Text>
        <Text style={styles.authHeadline}>Verify your identity</Text>
        <Text style={styles.authSub}>
          A few details help us keep your account and payments safe.
        </Text>
        <AuthField
          label="Full name as shown on your ID"
          value={fullName}
          onChangeText={setFullName}
          placeholder="Enter your full name"
        />
        <AuthField
          label="Date of birth"
          value={dateOfBirth}
          onChangeText={setDateOfBirth}
          placeholder="DD / MM / YYYY"
        />
        <AuthField
          label="National ID number"
          value={nationalId}
          onChangeText={setNationalId}
          placeholder="Enter your ID number"
        />
        <AuthField
          label="Phone number"
          value={phoneNumber}
          onChangeText={setPhoneNumber}
          placeholder="Enter your phone number"
          keyboardType="phone-pad"
        />
        <AuthGhostButton
          title={
            identityDocumentUploaded
              ? 'Identity document added'
              : 'Upload identity document'
          }
          onPress={() => setIdentityDocumentUploaded(true)}
        />
        {identityError !== '' && (
          <Text accessibilityRole="alert" style={styles.errorMessage}>
            {identityError}
          </Text>
        )}
        <AuthPrimaryButton
          title="Submit for verification"
          busy={apiBusy}
          onPress={() => handleSubmitIdentity()}
        />
        <AuthNote
          title="Your information is secure"
          message="Your details are used only to verify your identity and protect your account."
        />
      </AuthShell>
    );
  } else if (screen === 'identity-review') {
    content = (
      <AuthShell onBack={goBack} step="03 — 03">
        <Text style={styles.kicker}>IDENTITY VERIFICATION</Text>
        <Text style={styles.authHeadline}>
          {identityStatus === 'VERIFIED'
            ? 'Identity verified'
            : 'Verification in review'}
        </Text>
        <Text style={styles.authSub}>
          {identityStatus === 'VERIFIED'
            ? 'Your identity is confirmed. Protected payments are unlocked on this account.'
            : 'We have received your identity details. We will notify you when the review is complete.'}
        </Text>
        <View style={styles.reviewCard}>
          <Text style={styles.reviewStatus}>
            {identityStatus === 'VERIFIED' ? 'VERIFIED' : 'UNDER REVIEW'}
          </Text>
          <Text style={styles.reviewName}>{fullName}</Text>
          <Text style={styles.reviewDetail}>
            {identityDocumentUploaded
              ? 'Identity document received'
              : 'No document attached yet'}
          </Text>
          {identityRejection !== '' && (
            <Text accessibilityRole="alert" style={styles.reviewDetail}>
              {identityRejection}
            </Text>
          )}
        </View>
        <AuthPrimaryButton
          title="Continue to login"
          busy={apiBusy}
          onPress={() => endIdentitySession()}
        />
        <AuthNote
          title="You are all set for now"
          message="You can log in and explore your AirLipa wallet while your details are being reviewed."
        />
      </AuthShell>
    );
  } else if (screen === 'recover') {
    content = (
      <AuthShell onBack={goBack}>
        <Text style={styles.kicker}>ACCOUNT RECOVERY</Text>
        <Text style={styles.authHeadline}>Recover your account</Text>
        <Text style={styles.authSub}>
          Pick where the recovery code should go. Same routes as sign-in.
        </Text>
        <Text style={styles.authMethodCaption}>SEND CODE TO</Text>
        <View style={styles.authMethodRow}>
          <AuthMethodTab
            active={recoveryMethod === 'MOBILE'}
            label="Mobile"
            onSelect={() => setRecoveryMethod('MOBILE')}
          />
          <View style={styles.authMethodDivider} />
          <AuthMethodTab
            active={recoveryMethod === 'EMAIL'}
            label="Email"
            onSelect={() => setRecoveryMethod('EMAIL')}
          />
        </View>
        {recoveryMethod === 'MOBILE' ? (
          <AuthField
            label="Mobile number"
            value={phoneNumber}
            onChangeText={setPhoneNumber}
            placeholder="0754 000 111"
            keyboardType="phone-pad"
          />
        ) : (
          <AuthField
            label="Email address"
            value={email}
            onChangeText={setEmail}
            placeholder="name@example.com"
            keyboardType="email-address"
            autoCapitalize="none"
          />
        )}
        <AuthPrimaryButton
          title="Send recovery code"
          onPress={() => {
            // A recovery code sent to a mistyped number hands a stranger a login-reset token, so
            // the destination is validated before anything is dispatched.
            if (recoveryMethod === 'MOBILE' && !isTanzanianMobile(phoneNumber)) {
              setLoginError('Enter the mobile number on your account, e.g. 0713 004 551.');
              return;
            }
            if (recoveryMethod === 'EMAIL' && !email.includes('@')) {
              setLoginError('Enter a valid email address.');
              return;
            }
            setLoginError('');
            setScreen('code-sent');
          }}
        />
        {loginError !== '' && (
          <Text accessibilityRole="alert" style={styles.errorMessage}>
            {loginError}
          </Text>
        )}
        <AuthNote
          title="Need a hand?"
          message={
            recoveryMethod === 'MOBILE'
              ? 'Codes arrive within a minute. If nothing comes, check the number or use your email instead.'
              : 'If the code does not arrive, check your spam folder or use your mobile number instead.'
          }
        />
      </AuthShell>
    );
  } else if (screen === 'code-sent') {
    content = (
      <AuthShell onBack={goBack}>
        <Text style={styles.kicker}>ACCOUNT RECOVERY</Text>
        <Text style={styles.authHeadline}>Code sent</Text>
        <Text style={styles.authSub}>
          A recovery code was sent to{' '}
          {recoveryMethod === 'MOBILE' ? formatMsisdn(phoneNumber) : email}. It is valid for 10
          minutes.
        </Text>
        <View style={styles.reviewCard}>
          <Text style={styles.reviewStatus}>SENT</Text>
          <Text style={styles.reviewName}>
            {recoveryMethod === 'MOBILE' ? formatMsisdn(phoneNumber) : email}
          </Text>
          <Text style={styles.reviewDetail}>
            {recoveryMethod === 'MOBILE'
              ? 'The code expires after 10 minutes. Request a new one if nothing arrives.'
              : 'Check your inbox — and your spam folder if it is not there.'}
          </Text>
        </View>
        <AuthPrimaryButton
          title="Back to login"
          onPress={() => setScreen('login')}
        />
      </AuthShell>
    );
  } else if (screen === 'home') {
    const firstName = fullName.trim().split(/\s+/)[0] || 'there';
    const initials = fullName
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map(part => part.charAt(0).toUpperCase())
      .join('');
    const hour = new Date().getHours();
    const greeting =
      hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
    const protectedPayments = engine.list().filter(
      item => !['SETTLED', 'CANCELLED', 'EXPIRED'].includes(item.state),
    );
    const held = protectedPayments.reduce(
      (total, item) => total + item.allocations.unallocatedProtected,
      0,
    );
    const lastFour = (phoneNumber.match(/\d/g) ?? []).slice(-4).join('');

    content = page(
      'airlipa',
      <>
        <View style={styles.homeHeader}>
          <View style={styles.homeGreeting}>
            <Text style={styles.homeKicker}>{greeting}</Text>
            <Text style={styles.homeName}>Habari, {firstName}</Text>
          </View>
          <RoundButton
            label="Notifications"
            glyph="♧"
            onPress={() => setScreen('notifications')}
          />
        </View>

        <InfoBanner
          title="Sandbox wallet"
          message="Balance and payments are simulated test data. No bank, operator, or bill provider is contacted."
        />

        <View style={styles.walletPanel}>
          <View style={styles.walletSheen} />
          <View style={styles.walletTopRow}>
            <View>
              <Text style={styles.walletLabel}>WALLET</Text>
              <Text style={styles.walletOwner}>{fullName}</Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={showBalance ? 'Hide balance' : 'Show balance'}
              onPress={() => setShowBalance(value => !value)}
              style={styles.walletToggle}>
              <Icon
                name={showBalance ? 'eyeOff' : 'eye'}
                size={17}
                tone={colors.surface}
              />
            </Pressable>
          </View>
          <Text style={styles.walletAmount}>
            {showBalance ? `TZS ${balance.toLocaleString('en-US')}` : 'TZS ••••••'}
          </Text>
          <View style={styles.walletMetaRow}>
            <Text style={styles.walletMask}>Wallet ···· {lastFour || '0000'}</Text>
            <View style={styles.walletChips}>
              <View style={styles.walletChip}>
                <Text style={styles.walletChipText}>TZS</Text>
              </View>
              <View style={styles.walletChip}>
                <Text style={styles.walletChipText}>
                  {protectedPayments.length} PROTECTED
                </Text>
              </View>
            </View>
          </View>
        </View>

        <SpendingChart transactions={transactions} />

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="See escrow payments"
          onPress={() => setScreen('escrow')}
          style={({ pressed }) => [styles.heroBand, pressed && styles.pressed]}>
          <View style={styles.heroMotif}>
            <View style={styles.heroRing} />
            <View style={styles.heroRingInner}>
              <Icon name="shield" size={22} tone={colors.surface} />
            </View>
          </View>
          <View style={styles.heroCopy}>
            <Text style={styles.heroKicker}>PROTECTED NOW</Text>
            <Text style={styles.heroTitle}>
              {held > 0 ? `TZS ${held.toLocaleString('en-US')}` : 'Nothing protected yet'}
            </Text>
            <Text style={styles.heroBody}>
              {held > 0
                ? 'Held by our licensed partner. Released only when you confirm the deal went through.'
                : 'Pay for a purchase only after you confirm it arrived. That is what protection does.'}
            </Text>
            <Text style={styles.heroCta}>
              {held > 0 ? 'SEE YOUR PROTECTED PAYMENTS →' : 'START A PROTECTED PAYMENT →'}
            </Text>
          </View>
        </Pressable>

        <SectionHeading
          title="Recent activity"
          action="See all"
          onAction={() => setScreen('transactions')}
        />
        <ActivityCard
          items={transactions.slice(0, 4)}
          onSelect={item => {
            setSelectedTransaction(item);
            setScreen('transaction-detail');
          }}
        />
      </>,
      {
        subtitle: 'YOUR WALLET',
        // With no bottom bar this is the only permanent route to the profile, so Account takes the
        // header slot that carried the brand mark.
        trailing: <AccountButton initials={initials || 'AL'} onPress={() => setScreen('profile')} />,
      },
    );
  } else if (screen === 'send-recipient') {
    content = page(
      'SEND MONEY',
      <>
        <StepLabel step="1" total="4" label="Recipient details" />
        <Text style={styles.pageTitle}>Who are you paying?</Text>
        <ChannelTabs
          channel={transferChannel}
          onSelect={next => {
            setTransferChannel(next);
            setTransferError('');
          }}
        />
        <Text style={styles.channelHint}>
          {transferChannel === 'mobile'
            ? 'Lands in a mobile wallet, on the number you enter.'
            : 'Lands in a bank account. The bank matches the holder name before it clears.'}
        </Text>
        {/* One name field, above the tabs' consequence: whichever lane is chosen, the recipient's name
            is what the destination is checked against. */}
        <Field
          autoCapitalize="words"
          label="Recipient full name"
          onChangeText={value => {
            setTransferRecipient(value);
            setTransferError('');
          }}
          placeholder="As it appears on their account"
          value={transferRecipient}
        />
        {transferChannel === 'mobile' ? (
          <>
            <ProviderPicker
              label="Mobile money operator"
              onSelect={key => {
                setTransferProviderKey(key);
                setTransferError('');
              }}
              selected={transferProviderKey}
              testID="send-providers"
            />
            {/* Same rule as the top-up: an unselected wallet has no number to ask for. */}
            {transferProvider === null ? (
              <View style={styles.depositGap} testID="send-destination-gap" />
            ) : (
              <View style={styles.providerNumber} testID="send-number-field">
                <Field
                  keyboardType="phone-pad"
                  label={`${transferProvider.name} number`}
                  onChangeText={value => {
                    const key = transferProvider.key;
                    setTransferNumbers(current => ({ ...current, [key]: value }));
                    setTransferError('');
                  }}
                  placeholder="0754 000 111"
                  value={transferNumber}
                />
              </View>
            )}
          </>
        ) : (
          <>
            <BankPicker
              onSelect={key => {
                setTransferBankKey(key);
                setTransferError('');
              }}
              selected={transferBankKey}
            />
            <Field
              keyboardType="number-pad"
              label="Account number"
              onChangeText={value => {
                setTransferAccount(formatAccountNumber(value));
                setTransferError('');
              }}
              placeholder="0123 4567 890"
              value={transferAccount}
            />
          </>
        )}
        {destinationReady && (
          <DestinationChip
            detail={
              transferChannel === 'mobile'
                ? formatMsisdn(transferNumber)
                : `${transferBank?.name ?? 'Bank'} · ${transferAccount}`
            }
            mark={
              transferChannel === 'mobile'
                ? { logo: transferProvider?.logo, name: transferProvider?.name ?? 'Mobile money' }
                : {
                    monogram: transferBank?.short,
                    name: transferBank?.name ?? 'Bank',
                    tint: transferBank?.tint,
                  }
            }
            name={transferRecipient.trim() || 'Named on the next step'}
          />
        )}
        {transferError !== '' && (
          <Text accessibilityRole="alert" style={styles.errorMessage} testID="send-error">
            {transferError}
          </Text>
        )}
        <PrimaryButton
          title="Continue"
          onPress={() => {
            const name = transferRecipient.trim();
            if (name.length < 3) {
              setTransferError('Enter the recipient\u2019s full name, as it appears on their account.');
              return;
            }
            if (transferChannel === 'mobile') {
              if (transferProviderKey === null) {
                setTransferError('Pick which operator holds their wallet.');
                return;
              }
              if (transferNumber.trim() === '') {
                setTransferError(`Enter the ${transferProvider?.name ?? ''} number to send to.`);
                return;
              }
              // The same validator sign-up uses, in the same words: a number that cannot receive an
              // SMS cannot receive a transfer either.
              if (!isTanzanianMobile(transferNumber)) {
                setTransferError(
                  'That is not a Tanzanian mobile number. Use 06x or 07x, e.g. 0754 000 111.',
                );
                return;
              }
            } else {
              if (transferBankKey === null) {
                setTransferError('Choose the bank you are paying.');
                return;
              }
              if (transferAccount.replace(/\D/g, '').length < 8) {
                setTransferError('Enter the full account number, not a short reference.');
                return;
              }
            }
            setTransferError('');
            setScreen('send-amount');
          }}
        />
      </>,
      { subtitle: '1 / 4 · RECIPIENT', onBack: goBack },
    );
  } else if (screen === 'send-amount') {
    content = page(
      'SEND MONEY',
      <>
        <StepLabel step="2" total="4" label="Amount" />
        <Text style={styles.pageTitle}>How much would you like to send?</Text>
        <DestinationChip
          detail={
            // The wallet's mark carries the operator, so only the number is spelled out; a bank has no
            // mark worth trusting on its own, so its name stays. Same division as the review rows.
            transferChannel === 'mobile'
              ? formatMsisdn(transferNumber)
              : `${transferBank?.name ?? 'Bank'} · ${transferAccount}`
          }
          mark={
            transferChannel === 'mobile'
              ? { logo: transferProvider?.logo, name: transferProvider?.name ?? 'Mobile money' }
              : {
                  monogram: transferBank?.short,
                  name: transferBank?.name ?? 'Bank',
                  tint: transferBank?.tint,
                }
          }
          name={transferRecipient.trim()}
        />
        <AmountField
          onChangeText={value => {
            setTransferAmount(value);
            setTransferError('');
          }}
          note={`Wallet balance: TZS ${balance.toLocaleString('en-US')}`}
          presets={[10000, 25000, 50000, 100000]}
          value={transferAmount}
        />
        {/* The fee belongs where the amount is typed, not on the screen after it: a charge discovered
            at the last step is the one a user argues with. */}
        {transferAmountValue > 0 && (
          <View testID="send-cost">
            <SummaryCard
              rows={[
                ['You send', `TZS ${amountText(transferAmount)}`],
                ['Transfer fee', `TZS ${amountText(String(transferFeeValue))}`],
                ['Total from wallet', `TZS ${amountText(String(transferTotal))}`],
              ]}
            />
            <Text
              style={transferTotal > balance ? styles.costNoteWarn : styles.costNote}
              testID="send-cost-note"
            >
              {transferTotal > balance
                ? `TZS ${(transferTotal - balance).toLocaleString('en-US')} over what your wallet holds.`
                : `Wallet after this: TZS ${(balance - transferTotal).toLocaleString('en-US')}`}
            </Text>
          </View>
        )}
        {transferError !== '' && (
          <Text accessibilityRole="alert" style={styles.errorMessage} testID="send-error">
            {transferError}
          </Text>
        )}
        <PrimaryButton
          title="Review transfer"
          onPress={() => {
            if (transferAmountValue < TRANSFER_LIMITS.min) {
              setTransferError('Enter an amount of TZS 1,000 or more.');
              return;
            }
            if (transferAmountValue > TRANSFER_LIMITS.max) {
              setTransferError(
                'Single transfers are limited to TZS 5,000,000. Try a smaller amount.',
              );
              return;
            }
            if (transferTotal > balance) {
              setTransferError(
                `Your wallet holds TZS ${balance.toLocaleString('en-US')}. Add money or send less.`,
              );
              return;
            }
            setTransferError('');
            setScreen('send-review');
          }}
        />
      </>,
      { subtitle: '2 / 4 · AMOUNT', onBack: goBack },
    );
  } else if (screen === 'send-review') {
    content = page(
      'SEND MONEY',
      <>
        <StepLabel step="3" total="4" label="Review transfer" />
        <Text style={styles.pageTitle}>Review your transfer</Text>
        <SummaryCard
          rows={
            transferChannel === 'mobile'
              ? [
                  ['Recipient', transferRecipient.trim()],
                  // The operator's mark stands in for its name, exactly as on the top-up review, and
                  // the number is what the money is addressed to.
                  [
                    'Mobile money',
                    formatMsisdn(transferNumber),
                    {
                      logo: transferProvider?.logo,
                      name: transferProvider?.name ?? 'Mobile money',
                    },
                  ],
                  ['Amount', `TZS ${amountText(transferAmount)}`],
                  ['Transfer fee', `TZS ${amountText(String(transferFeeValue))}`],
                  ['Total', `TZS ${amountText(String(transferTotal))}`],
                ]
              : [
                  ['Recipient', transferRecipient.trim()],
                  // Spelled out in full, because 'NBC' on its own is not enough to catch a typo in a
                  // bank name before money moves.
                  ['Bank', transferBank?.name ?? ''],
                  [
                    'Account number',
                    transferAccount,
                    {
                      monogram: transferBank?.short,
                      name: transferBank?.name ?? 'Bank',
                      tint: transferBank?.tint,
                    },
                  ],
                  ['Amount', `TZS ${amountText(transferAmount)}`],
                  ['Transfer fee', `TZS ${amountText(String(transferFeeValue))}`],
                  ['Total', `TZS ${amountText(String(transferTotal))}`],
                ]
          }
        />
        <InfoBanner
          title="Check the number once more"
          message="A transfer sent to the wrong account may not be reversible, whether it lands in a wallet or a bank."
        />
        <PrimaryButton
          title="Continue to confirmation"
          onPress={() => {
            setTransferOtp(['', '', '', '', '', '']);
            setTransferOtpMessage('');
            setScreen('send-confirm');
          }}
        />
      </>,
      { subtitle: '3 / 4 · REVIEW', onBack: goBack },
    );
  } else if (screen === 'send-confirm') {
    content = page(
      'SEND MONEY',
      <>
        <StepLabel step="4" total="4" label="Confirm transfer" />
        <View style={styles.lockBadge}>
          <Icon name="shield" size={21} tone={colors.blue} />
        </View>
        <Text style={styles.pageTitle}>Code Verification</Text>
        <Text style={styles.mutedText}>
          Sandbox only: no SMS is sent. Enter any 6 digits to record this simulated transfer. TZS{' '}
          {amountText(String(transferTotal))} leaves your wallet, including a{' '}
          TZS {amountText(String(transferFeeValue))} fee.
        </Text>
        <View style={styles.codeRow}>
          {transferOtp.map((digit, index) => (
            <TextInput
              accessibilityLabel={`Transfer code digit ${index + 1}`}
              key={index}
              keyboardType="number-pad"
              maxLength={1}
              onChangeText={value => {
                const next = value.replace(/[^0-9]/g, '').slice(-1);
                setTransferOtp(current =>
                  current.map((item, itemIndex) => (itemIndex === index ? next : item)),
                );
                setTransferOtpMessage('');
              }}
              style={styles.authCodeInput}
              value={digit}
            />
          ))}
        </View>
        {transferOtpMessage !== '' && (
          <Text
            accessibilityRole="alert"
            style={
              transferOtpMessage.startsWith('New code')
                ? styles.successMessage
                : styles.errorMessage
            }
          >
            {transferOtpMessage}
          </Text>
        )}
        <PrimaryButton
          title={`Send TZS ${amountText(transferAmount)}`}
          busy={apiBusy}
          onPress={() => {
            if (!transferOtp.every(Boolean)) {
              setTransferOtpMessage('Enter the 6-digit code to continue.');
              return;
            }
            setTransferOtpMessage('');
            void submitWalletAction(
              token =>
                createSandboxTransfer(token, {
                  recipient: transferRecipient.trim() || 'Transfer',
                  channel: transferChannel,
                  provider:
                    transferChannel === 'mobile'
                      ? transferProvider?.name ?? 'Mobile money'
                      : transferBank?.name ?? 'Bank',
                  destination:
                    transferChannel === 'mobile'
                      ? formatMsisdn(transferNumber)
                      : transferAccount.replace(/\D/g, ''),
                  amount: transferAmountValue,
                }),
              'send-receipt',
              setTransferOtpMessage,
            );
          }}
        />
        <Pressable
          accessibilityLabel="Resend code"
          onPress={() => {
            setTransferOtp(['', '', '', '', '', '']);
            setTransferOtpMessage(
              'Sandbox mode does not send verification codes.',
            );
          }}
          style={({ pressed }) => [styles.linkButton, pressed && styles.pressed]}
        >
          <Text style={styles.linkText}>Resend code</Text>
        </Pressable>
      </>,
      { subtitle: '4 / 4 · CODE VERIFICATION', onBack: goBack },
    );
  } else if (screen === 'send-receipt') {
    content = transactionReceiptPage(
      page,
      selectedTransaction,
      'Sandbox transfer recorded',
      () => setScreen('home'),
      () => setScreen('transactions'),
      receiptActions,
    );
  } else if (screen === 'deposit-amount') {
    const numericAmount = Number(depositAmount.replace(/\D/g, '')) || 0;
    const amountReady = numericAmount >= 1000 && numericAmount <= 5_000_000;
    content = page(
      'ADD MONEY',
      <>
        <Text style={styles.pageTitle}>Add money to your wallet</Text>
        <ProviderPicker
          selected={depositProviderKey}
          onSelect={key => {
            setDepositProviderKey(key);
            setDepositError('');
          }}
        />
        {/* The label names the provider whose wallet this is, so the field cannot be read as "your
            AirLipa number" or as the number money is being sent to. It appears with a selection
            because an unselected provider has no wallet to number. */}
        {depositProvider === null && (
          <View style={styles.depositGap} testID="deposit-source-gap" />
        )}
        {depositProvider !== null && (
          <View style={styles.providerNumber} testID="deposit-number-field">
            <Field
              keyboardType="phone-pad"
              label={`${depositProvider.name} number`}
              onChangeText={value => {
                const key = depositProvider.key;
                setProviderNumbers(current => ({ ...current, [key]: value }));
                setDepositError('');
              }}
              placeholder="0754 000 111"
              value={depositNumber}
            />
          </View>
        )}
        <AmountField
          value={depositAmount}
          onChangeText={value => {
            setDepositAmount(value);
            setDepositError('');
          }}
          presets={[10000, 25000, 50000, 100000]}
          note={`Wallet balance: TZS ${balance.toLocaleString('en-US')}`}
        />
        {depositProvider !== null && amountReady && (
          <View style={styles.depositPreview} testID="deposit-preview">
            <View style={styles.depositPreviewCopy}>
              <Text style={styles.depositPreviewLabel}>Wallet after this</Text>
              <Text style={styles.depositPreviewMeta}>From {depositProvider.name}</Text>
            </View>
            <Text style={styles.depositPreviewAmount}>
              TZS {(balance + numericAmount).toLocaleString('en-US')}
            </Text>
          </View>
        )}
        {depositError !== '' && (
          <Text accessibilityRole="alert" style={styles.errorMessage}>
            {depositError}
          </Text>
        )}
        <PrimaryButton
          title="Continue"
          onPress={() => {
            if (depositProviderKey === null) {
              setDepositError('Pick which provider you are adding money from.');
              return;
            }
            if (depositNumber.trim() === '') {
              setDepositError(`Enter the ${depositProvider?.name ?? ''} number to top up.`);
              return;
            }
            // Use the same Tanzanian mobile-number shape that account registration accepts.
            if (!isTanzanianMobile(depositNumber)) {
              setDepositError('That is not a Tanzanian mobile number. Use 06x or 07x, e.g. 0754 000 111.');
              return;
            }
            const amount = Number(depositAmount.replace(/\D/g, '')) || 0;
            if (amount < 1000) {
              setDepositError('Enter an amount of TZS 1,000 or more.');
              return;
            }
            if (amount > 5_000_000) {
              setDepositError('Single top-ups are limited to TZS 5,000,000. Try a smaller amount.');
              return;
            }
            setDepositError('');
            setScreen('deposit-review');
          }}
        />
      </>,
      { subtitle: '1 / 3 · AMOUNT', onBack: goBack },
    );
  } else if (screen === 'deposit-review') {
    content = page(
      'ADD MONEY',
      <>
        <StepLabel step="2" total="3" label="Review top-up" />
        <Text style={styles.pageTitle}>Review top-up</Text>
        <SummaryCard
          rows={[
            ['Amount to add', `TZS ${amountText(depositAmount)}`],
            ['Fee', 'TZS 0'],
            depositProvider !== null
              ? [
                  'Coming from',
                  depositNumber.trim() === '' ? 'your wallet' : formatMsisdn(depositNumber),
                  { logo: depositProvider.logo, name: depositProvider.name },
                ]
              : ['Coming from', 'Mobile wallet'],
            ['Wallet after this', `TZS ${(balance + (Number(depositAmount.replace(/\D/g, '')) || 0)).toLocaleString('en-US')}`],
          ]}
        />
        {/* The paragraph that used to sit here explained that a top-up cannot touch protected
            money. The summary above already shows the wallet moving and the fee, and this is the one
            screen in the app where a sentence between the numbers and the button is pure friction. */}
        <PrimaryButton title="Continue" onPress={() => setScreen('deposit-confirm')} />
      </>,
      { subtitle: '2 / 3 · REVIEW', onBack: goBack },
    );
  } else if (screen === 'deposit-confirm') {
    content = page(
      'ADD MONEY',
      <>
        <View style={styles.lockBadge}>
          {/* This badge was still printing the raw character "▣" instead of an icon - the only place
              left in the deposit flow. The step is a code arriving on a phone, so the shield fits. */}
          <Icon name="shield" size={21} tone={colors.blue} />
        </View>
        <Text style={styles.pageTitle}>Code Verification</Text>
        <Text style={styles.mutedText}>
          Sandbox only: no SMS is sent. Enter any 6 digits to record a simulated top-up.
        </Text>
        <View style={styles.codeRow}>
          {depositOtp.map((digit, index) => (
            <TextInput
              accessibilityLabel={`Top-up code digit ${index + 1}`}
              key={index}
              keyboardType="number-pad"
              maxLength={1}
              onChangeText={value => {
                const next = value.replace(/[^0-9]/g, '').slice(-1);
                setDepositOtp(current =>
                  current.map((item, itemIndex) => (itemIndex === index ? next : item)),
                );
                setDepositOtpMessage('');
              }}
              style={styles.authCodeInput}
              value={digit}
            />
          ))}
        </View>
        {depositOtpMessage !== '' && (
          <Text
            accessibilityRole="alert"
            style={
              depositOtpMessage.startsWith('New code')
                ? styles.successMessage
                : styles.errorMessage
            }>
            {depositOtpMessage}
          </Text>
        )}
        <PrimaryButton
          title={`Add TZS ${amountText(depositAmount)}`}
          busy={apiBusy}
          onPress={() => {
            if (!depositOtp.every(Boolean)) {
              setDepositOtpMessage('Enter the 6-digit code to continue.');
              return;
            }
            setDepositOtpMessage('');
            void submitWalletAction(
              token =>
                createSandboxDeposit(token, {
                  provider: depositProvider?.name ?? 'Mobile wallet',
                  destination: formatMsisdn(depositNumber),
                  amount: Number(depositAmount.replace(/\D/g, '')) || 0,
                }),
              'deposit-receipt',
              setDepositOtpMessage,
            );
          }}
        />
        <Pressable
          accessibilityLabel="Resend code"
          onPress={() => {
            setDepositOtp(['', '', '', '', '', '']);
            setDepositOtpMessage('Sandbox mode does not send verification codes.');
          }}
          style={({ pressed }) => [styles.linkButton, pressed && styles.pressed]}>
          <Text style={styles.linkText}>Resend code</Text>
        </Pressable>
      </>,
      { subtitle: '3 / 3 · CODE VERIFICATION', onBack: goBack },
    );
  } else if (screen === 'deposit-receipt') {
    content = transactionReceiptPage(
      page,
      selectedTransaction,
      'Sandbox top-up recorded',
      () => setScreen('home'),
      () => setScreen('transactions'),
      receiptActions,
    );
  } else if (screen === 'bills') {
    const providers = [
      ['T', 'TANESCO - Electricity (LUKU)', 'Electricity'],
      ['W', 'DAWASA - Water', 'Water'],
      ['I', 'Internet', 'Internet'],
      ['TV', 'Television', 'TV subscription'],
      ['E', 'Education fees', 'Schools and universities'],
      ['+', 'Other utilities', 'More service providers'],
    ];
    content = page(
      'BILL PAYMENTS',
      <>
        <Text style={styles.pageTitle}>Choose a provider</Text>
        <Text style={styles.mutedText}>Pay bills securely from your AirLipa wallet.</Text>
        <View style={styles.providerList}>
          {providers.map(([glyph, label, detail]) => (
            <FeatureRow
              key={label}
              glyph={glyph}
              title={label}
              detail={detail}
              onPress={() => {
                setBillProvider(label);
                setBillOrigin('bills');
                setScreen('bill-details');
              }}
            />
          ))}
        </View>
        <InfoBanner
          title="Sandbox government entry"
          message="Government control numbers are not looked up or paid; this flow only records a simulated ledger entry."
        />
        <SecondaryButton
          title="Government payments"
          onPress={() => {
            setBillOrigin('government');
            setScreen('government');
          }}
        />
      </>,
      { subtitle: '1 / 4 · PROVIDER', onBack: goBack },
    );
  } else if (screen === 'bill-details') {
    content = page(
      'BILL PAYMENTS',
      <>
        <StepLabel step="2" total="4" label="Bill details" />
        <Text style={styles.pageTitle}>Enter bill details</Text>
        <Text style={styles.mutedText}>{billProvider}</Text>
        <Field
          label="Meter / reference number"
          value={billReference}
          onChangeText={setBillReference}
          placeholder="Enter reference number"
          keyboardType="number-pad"
        />
        <Field
          label="Payment amount (TZS)"
          value={billAmount}
          onChangeText={setBillAmount}
          placeholder="Enter amount"
          keyboardType="number-pad"
        />
        <InfoBanner
          title="Sandbox entry"
          message="This flow does not contact the bill provider or settle a real payment."
        />
        <PrimaryButton title="Fetch bill" onPress={() => setScreen('bill-review')} />
      </>,
      { subtitle: '2 / 4 · BILL DETAILS', onBack: goBack },
    );
  } else if (screen === 'bill-review') {
    content = page(
      'BILL PAYMENTS',
      <>
        <StepLabel step="3" total="4" label="Review bill payment" />
        <Text style={styles.pageTitle}>Review bill payment</Text>
        <SummaryCard
          rows={[
            ['Provider', billProvider],
            ['Reference', billReference || '9912 3456 7890'],
            ['Customer', fullName],
            ['Amount', `TZS ${amountText(billAmount)}`],
            ['Payment fee', 'TZS 500'],
            ['Total', `TZS ${amountText(String(billAmountValue + 500))}`],
          ]}
        />
        <InfoBanner
          title="Sandbox only"
          message="No bill provider is contacted. The wallet ledger will record a simulated payment and TZS 500 fee."
        />
        <PrimaryButton title="Continue to confirmation" onPress={() => setScreen('bill-confirm')} />
      </>,
      { subtitle: '3 / 4 · REVIEW', onBack: goBack },
    );
  } else if (screen === 'bill-confirm') {
    content = page(
      'BILL PAYMENTS',
      <>
        <StepLabel step="4" total="4" label="Confirm payment" />
        <Text style={styles.pageTitle}>Confirm bill payment</Text>
        <Text style={styles.mutedText}>
          This is a sandbox entry only. No PIN is checked and no bill provider is contacted.
        </Text>
        {billError !== '' && (
          <Text accessibilityRole="alert" style={styles.errorMessage}>
            {billError}
          </Text>
        )}
        <PrimaryButton
          title="Pay bill"
          busy={apiBusy}
          onPress={() =>
            void submitWalletAction(
              token =>
                createSandboxBillPayment(token, {
                  provider: billProvider,
                  reference: billReference,
                  amount: Number(billAmount.replace(/\D/g, '')) || 0,
                }),
              'bill-receipt',
              setBillError,
            )
          }
        />
      </>,
      { subtitle: '4 / 4 · CONFIRM', onBack: goBack },
    );
  } else if (screen === 'bill-receipt') {
    content = transactionReceiptPage(
      page,
      selectedTransaction,
      billProvider === 'Government payment'
        ? 'Sandbox government entry recorded'
        : 'Sandbox bill payment recorded',
      () => setScreen('bills'),
      () => setScreen('transactions'),
      receiptActions,
    );
  } else if (screen === 'government') {
    content = page(
      'GOVERNMENT PAYMENTS',
      <>
        <Text style={styles.pageTitle}>Pay a control number</Text>
        <Text style={styles.mutedText}>
          Enter the control number printed on your government invoice.
        </Text>
        <Field
          label="Control number"
          value={controlNumber}
          onChangeText={setControlNumber}
          placeholder="Enter control number"
          keyboardType="number-pad"
        />
        <InfoBanner
          title="Sandbox only"
          message="No government provider is contacted. Review the details before recording a simulated entry."
        />
        <PrimaryButton
          title="Find control number"
          onPress={() => {
            setBillProvider('Government payment');
            setBillReference(controlNumber || '9912 3456 7890');
            setBillAmount('32900');
            setBillOrigin('government');
            setScreen('bill-review');
          }}
        />
      </>,
      { subtitle: 'CONTROL NUMBER', onBack: goBack },
    );
  } else if (screen === 'transactions') {
    const filters = ['All', 'Simulated'];
    const filtered = transactions.filter(
      item => transactionFilter === 'All' || item.status === transactionFilter,
    );
    content = page(
      'TRANSACTIONS',
      <>
        <Text style={styles.pageTitle}>Your activity</Text>
        <Text style={styles.mutedText}>Track your payments and transfers.</Text>
        <View style={styles.filterRow}>
          {filters.map(filter => (
            <FilterChip
              key={filter}
              label={filter}
              selected={transactionFilter === filter}
              onPress={() => setTransactionFilter(filter)}
            />
          ))}
        </View>
        {filtered.length === 0 ? (
          <EmptyState
            title="No transactions found"
            message="Try another filter to see more activity."
          />
        ) : (
          <ActivityCard
            items={filtered}
            onSelect={item => {
              setSelectedTransaction(item);
              setScreen('transaction-detail');
            }}
          />
        )}
      </>,
      { onBack: goBack },
    );
  } else if (screen === 'transaction-detail') {
    content = page(
      'TRANSACTION DETAILS',
      <>
        <View style={styles.receiptAmount}>
          <Text style={styles.mutedText}>{selectedTransaction.title}</Text>
          <Text style={styles.amountLarge}>
            {`${
              selectedTransaction.kind === 'received' ||
              selectedTransaction.kind === 'deposit'
                ? '+'
                : '−'
            }TZS ${selectedTransaction.amount.toLocaleString('en-US')}`}
          </Text>
          <StatusBadge status={selectedTransaction.status} />
        </View>
        <SummaryCard
          rows={[
            ['Description', selectedTransaction.detail],
            ['Reference', selectedTransaction.id],
            ['Date', selectedTransaction.date],
            ['Status', selectedTransaction.status],
          ]}
        />
        <SecondaryButton
          title="Get help with this transaction"
          onPress={() => setScreen('help')}
        />
      </>,
      { onBack: goBack },
    );
  } else if (screen === 'more') {
    content = page(
      'MORE',
      <>
        <Text style={styles.pageTitle}>Explore AirLipa</Text>
        <Text style={styles.mutedText}>More tools for your money.</Text>
        <FeatureRow
          glyph="◷"
          title="Transactions"
          detail="See your account activity"
          onPress={() => setScreen('transactions')}
        />
        <FeatureRow
          glyph="◇"
          title="Escrow"
          detail="Money held by our licensed partner until you confirm"
          onPress={() => setScreen('escrow')}
        />
        <FeatureRow
          glyph="▣"
          title="Bill payments"
          detail="Electricity, water, internet and TV"
          onPress={() => setScreen('bills')}
        />
        <FeatureRow
          glyph="▣"
          title="Government payments"
          detail="Pay with a control number"
          onPress={() => {
            setBillOrigin('government');
            setScreen('government');
          }}
        />
        <FeatureRow
          glyph="♧"
          title="Notifications"
          detail="Payment updates and messages"
          onPress={() => setScreen('notifications')}
        />
        <FeatureRow
          glyph="⚙"
          title="Security"
          detail="PIN, biometrics and devices"
          onPress={() => setScreen('security')}
        />
        <FeatureRow
          glyph="◎"
          title="Your profile"
          detail="Personal details and preferences"
          onPress={() => setScreen('profile')}
        />
      </>,
      { onBack: goBack },
    );
  } else if (screen === 'escrow') {
    const payments = engine.list();
    const heldTotal = payments.reduce(
      (total, item) => total + item.allocations.unallocatedProtected,
      0,
    );
    const openCount = payments.filter(
      item => !['SETTLED', 'CANCELLED', 'EXPIRED'].includes(item.state),
    ).length;
    content = page(
      'ESCROW',
      <>
        <Text style={styles.pageTitle}>Escrow</Text>
        <Text style={styles.mutedText}>
          Our licensed partner holds the money until you release it.
        </Text>
        <View style={styles.ppSummaryCard}>
          <View style={styles.ppSummaryRow}>
            <View style={styles.ppSummaryItem}>
              <Text style={styles.ppSummaryLabel}>VALUE PROTECTED NOW</Text>
              <Text style={styles.ppSummaryValue}>
                {showBalance ? `TZS ${heldTotal.toLocaleString('en-US')}` : 'TZS ••••••'}
              </Text>
            </View>
            <View style={styles.ppSummaryDivider} />
            <View style={styles.ppSummaryItem}>
              <Text style={styles.ppSummaryLabel}>OPEN AGREEMENTS</Text>
              <Text style={styles.ppSummaryValue}>{openCount}</Text>
            </View>
          </View>
        </View>
        <PrimaryButton
          title="Start an escrow payment"
          onPress={() => {
            setActivePpId(null);
            setEngineMessage('');
            setScreen('escrow-create');
          }}
        />
        <SectionHeading title="Your agreements" />
        {payments.length === 0 && (
          <EmptyState
            title="No escrow payments yet"
            message="Start one when you buy from a seller you have not dealt with before."
          />
        )}
        {payments.map(item => (
          <PpListCard
            key={item.escrowId}
            payment={item}
            onPress={() => {
              setActivePpId(item.escrowId);
              setEngineMessage('');
              setScreen('escrow-active');
            }}
          />
        ))}
      </>,
      { onBack: goBack },
    );
  } else if (screen === 'escrow-create') {
    content = page(
      'NEW ESCROW',
      <>
        <Text style={styles.pageTitle}>Start an escrow contract</Text>
        <Text style={styles.mutedText}>
          Describe the deal, then send the contract to the seller. Nothing is paid until they
          accept.
        </Text>
        <Field
          label="Item or service"
          value={escrowName}
          onChangeText={setEscrowName}
          placeholder="e.g. Refurbished laptop"
        />
        <Field
          label="Seller name"
          value={escrowCounterparty}
          onChangeText={setEscrowCounterparty}
          placeholder="Enter the seller name"
        />
        <AmountField value={escrowAmount} onChangeText={setEscrowAmount} />
        <Field
          label="When should the money be released?"
          value={escrowTerms}
          onChangeText={setEscrowTerms}
          placeholder="e.g. When I confirm the laptop works"
          multiline
        />
        {engineMessage !== '' && (
          <Text accessibilityRole="alert" style={styles.errorMessage}>
            {engineMessage}
          </Text>
        )}
        <PrimaryButton
          title="Create contract"
          {...workingOn('create', () => {
            const amount = Number(escrowAmount.replace(/\D/g, ''));
            if (!escrowName.trim() || !escrowCounterparty.trim()) {
              setEngineMessage('Add the item and the seller before continuing.');
              return;
            }
            if (!Number.isInteger(amount) || amount < 1000) {
              setEngineMessage('Enter a whole amount of TZS 1,000 or more.');
              return;
            }
            try {
              const payment = createPilotDraft(engine, {
                humanReference: `PP-${Math.random().toString(36).slice(2, 6).toUpperCase()}-${Math.floor(
                  Math.random() * 90 + 10,
                )}`,
                requiredAmount: amount,
              });
              // Creating the contract is the buyer signing their side; the seller signs from the
              // link. That is one tap for the buyer instead of a separate acceptance screen with
              // nothing new to read.
              const accepted = runPp(
                'accept terms',
                engine.recordAcceptance({
                  protectedPaymentId: payment.escrowId,
                  actor: buyerActor,
                  party: 'BUYER',
                  channel: 'APP',
                  language: 'en',
                  deviceOrSessionEvidence: 'device:airlipa-app',
                }),
              );
              setActivePpId(payment.escrowId);
              if (accepted) {
                setEngineMessage('');
                openAgreementShare();
              }
            } catch (error) {
              setEngineMessage(
                error instanceof Error ? error.message : 'The agreement could not be drafted.',
              );
              bump();
            }
          })}
        />
        <Text style={styles.ppFinePrint}>
          Creating the contract records your acceptance. The fee is shown before you pay anything,
          and the money only moves once {escrowCounterparty.trim() || 'the seller'} accepts.
        </Text>
      </>,
      { onBack: goBack },
    );
  } else if (screen === 'escrow-dispute') {
    const available = activePp ? activePp.allocations.unallocatedProtected : 0;
    content = page(
      'RAISE A DISPUTE',
      <>
        <Text style={styles.pageTitle}>Tell us what went wrong</Text>
        <Text style={styles.mutedText}>
          An eligible dispute freezes the money while an independent analyst reviews it. It
          does not move anything.
        </Text>
        <Text style={styles.ppFrozenNote}>
          Up to TZS {available.toLocaleString('en-US')} can be frozen.
        </Text>
        <View style={styles.disputeReasons}>
          {DISPUTE_REASONS.map(reason => (
            <FilterChip
              key={reason.code}
              label={reason.label}
              selected={disputeReason === reason.code}
              onPress={() => setDisputeReason(reason.code)}
            />
          ))}
        </View>
        <Field
          label="What happened?"
          value={disputeDetail}
          onChangeText={setDisputeDetail}
          placeholder="Describe the problem and any evidence you have"
          multiline
        />
        {engineMessage !== '' && (
          <Text accessibilityRole="alert" style={styles.errorMessage}>
            {engineMessage}
          </Text>
        )}
        <PrimaryButton
          title="Freeze the money and open a dispute"
          {...workingOn('dispute', () => {
            if (!activePp) {
              return;
            }
            if (
              runPp(
                'open dispute',
                engine.openDispute({
                  ...envelope(activePp, buyerActor, disputeDetail || 'buyer dispute'),
                  reasonCode: disputeReason,
                  description: disputeDetail,
                  // Pilot scope disputes the whole protected amount (§6.15); there is no slider
                  // here pretending otherwise.
                  disputedAmount: available,
                  evidenceRefs: ['app:buyer-statement'],
                }),
              )
            ) {
              setScreen('escrow-active');
            }
          })}
        />
        <InfoBanner
          title="What happens next"
          message="We open a case for you and freeze the money. An analyst who is not you or the seller reviews the evidence, then decides whether to refund, release or split it."
        />
      </>,
      { onBack: goBack },
    );
  } else if (screen === 'escrow-share') {
    content =
      activePp !== null && activePp !== undefined ? (
        <AgreementShare
          payment={activePp}
          engine={engine}
          sheet={shareSheet}
          onPatch={patch => setShareSheet(current => ({ ...current, ...patch }))}
          onRefresh={bump}
          onBack={goBack}
          onPreview={token => {
            setPreviewToken(token);
            setScreen('escrow-verify');
          }}
        />
      ) : (
        page('SHARE AGREEMENT', <EmptyState title="Nothing to share" message="Start a protected payment first." />, { onBack: goBack })
      );
  } else if (screen === 'escrow-verify') {
    const shared = describeSharedAgreement(engine, previewToken);
    // The link is the counterparty's screen, so this is where their side of the agreement is acted
    // on: accepting the terms, dispatching, handing over a courier reference, or declining. The
    // engine decides what is allowed (`canAccept`/`canFulfil`); the link only decides what is shown.
    const linked =
      shared.view === undefined
        ? undefined
        : engine.byHumanReference(shared.view.humanReference);
    const viewerParty = shared.view?.counterpartyParty ?? 'SELLER';
    const viewerActor = viewerParty === 'SELLER' ? sellerActor : buyerActor;
    const openLinkActions = linked !== undefined && shared.view !== undefined;
    const canAccept = openLinkActions && shared.view!.canAccept;
    const canFulfil = openLinkActions && shared.view!.canFulfil;
    content = page(
      'SHARED CONTRACT',
      <>
        {shared.view === undefined || linked === undefined ? (
          <>
            <Text style={styles.pageTitle}>This link has closed</Text>
            <Text style={styles.mutedText}>{shared.message}</Text>
          </>
        ) : (
          <>
            <Text style={styles.pageTitle}>
              {linked.terms.orderSnapshot.items[0]?.label ?? 'Protected contract'}
            </Text>
            <Text style={styles.mutedText}>
              TZS {linked.terms.requiredAmount.toLocaleString('en-US')} · you are the{' '}
              {viewerParty === 'SELLER' ? 'seller' : 'buyer'} on this contract
            </Text>
            <EscrowTimeline payment={linked} />
            <InfoBanner
              title="Where this stands"
              message={shared.statusLine ?? ''}
            />

            {/* The counterparty's own actions. Each one is the same engine command their own app
                would send; the link is simply how this app reaches them, so nobody has to press a
                button on behalf of somebody else. */}
            {canAccept && (
              <>
                <SectionHeading title="Your move" />
                <Text style={styles.mutedText}>
                  Accept the same version the buyer accepted. Nothing is charged to either of you
                  until the buyer pays.
                </Text>
                <PrimaryButton
                  title="Accept this contract"
                  {...workingOn('accept', () =>
                    runPp(
                      'acceptance from the link',
                      engine.recordAcceptance({
                        protectedPaymentId: linked.escrowId,
                        actor: viewerActor,
                        party: viewerParty,
                        channel: 'WEB',
                        language: 'en',
                        deviceOrSessionEvidence: 'device:shared-link',
                      }),
                    ),
                  )}
                />
              </>
            )}

            {canFulfil && linked.state === 'FUNDED_PROTECTED' && (
              <>
                <SectionHeading title="Your move" />
                <Text style={styles.mutedText}>
                  The buyer's money is protected. Tell us when the order is on its way.
                </Text>
                <PrimaryButton
                  title="Mark as dispatched"
                  {...workingOn('dispatch', () =>
                    runPp(
                      'dispatch from the link',
                      engine.startFulfilment(
                        envelope(linked, sellerActor, 'seller dispatched from the link'),
                      ),
                    ),
                  )}
                />
                <SecondaryButton
                  title="I cannot fulfil this — refund the buyer"
                  {...workingOn('decline', () => {
                    const declined = runPp(
                      'decline from the link',
                      engine.sellerDeclines(
                        envelope(linked, sellerActor, 'seller cannot fulfil the order'),
                      ),
                    );
                    // The refund is an outcome like any other: it still has to be paid out and
                    // closed, and the buyer is waiting for it.
                    if (declined) {
                      completePayout(engine, linked.escrowId, runPp);
                    }
                  })}
                />
              </>
            )}

            {canFulfil && linked.state === 'FULFILMENT_IN_PROGRESS' && (
              <>
                <SectionHeading title="Your move" />
                <Text style={styles.mutedText}>
                  Add the courier reference once the order is delivered. The buyer is asked to
                  confirm.
                </Text>
                <Field
                  label="Courier tracking reference"
                  value={courierRef}
                  onChangeText={setCourierRef}
                  placeholder="e.g. NMB-COURIER-88213"
                />
                <PrimaryButton
                  title="Mark as delivered"
                  {...workingOn('deliver', () => {
                    const reference = courierRef.trim();
                    if (reference === '') {
                      setEngineMessage('Add the courier tracking reference first.');
                      return;
                    }
                    runPp(
                      'delivery from the link',
                      engine.verifyDelivery({
                        envelope: envelope(linked, webhookActor, 'courier delivery record'),
                        evidenceRef: `COURIER-${reference}`,
                        evidenceSource: 'COURIER',
                        reportedBy: 'INTEGRATED_SYSTEM',
                      }),
                    );
                  })}
                />
              </>
            )}

            {engineMessage !== '' && (
              <Text accessibilityRole="alert" style={styles.errorMessage}>
                {engineMessage}
              </Text>
            )}
            <Text style={styles.ppFinePrint}>
              This page always shows the live contract. Only your own steps appear here.
            </Text>
          </>
        )}
      </>,
      { onBack: goBack },
    );
  } else if (screen === 'escrow-active') {
    content = activePp ? (
      <PpDetail
        payment={activePp}
        engine={engine}
        message={engineMessage}
        onAction={(label, outcome) => runPp(label, outcome)}
        onBack={goBack}
        onOpenDispute={() => setScreen('escrow-dispute')}
        onOpenShare={() => openAgreementShare()}
        onPay={() => (activePp ? payIntoEscrow(activePp) : undefined)}
        onShow={reference => {
          setActivePpId(reference);
          bump();
        }}
      />
    ) : (
      page(
        'PROTECTED PAYMENT',
        <EmptyState
          title="No agreement open"
          message="Start a protected payment to see its full lifecycle."
        />,
        { onBack: goBack },
      )
    );
  
  } else if (screen === 'security') {
    content = page(
      'SECURITY',
      <>
        <Text style={styles.pageTitle}>Keep your account secure</Text>
        <FeatureRow
          glyph="▣"
          title="Change your PIN"
          detail="Update the PIN used to authorize payments"
          onPress={() => setScreen('security-pin')}
        />
        <View style={styles.settingRow}>
          <View style={styles.settingCopy}>
            <Text style={styles.rowTitle}>Biometric login</Text>
            <Text style={styles.rowDetail}>Use Face ID or fingerprint to log in</Text>
          </View>
          <Toggle
            enabled={biometricsEnabled}
            onPress={() => setBiometricsEnabled(value => !value)}
            label="Biometric login"
          />
        </View>
        <FeatureRow
          glyph="▤"
          title="Trusted devices"
          detail="Manage devices signed in to your account"
          onPress={() => setScreen('trusted-devices')}
        />
        <InfoBanner
          title="Never share your PIN"
          message="AirLipa will never ask you to share your PIN or one-time verification code."
        />
      </>,
      { onBack: goBack },
    );
  } else if (screen === 'security-pin') {
    content = page(
      'CHANGE PIN',
      <>
        <Text style={styles.pageTitle}>Update your security PIN</Text>
        <Field
          label="Current PIN"
          value={password}
          onChangeText={setPassword}
          placeholder="Enter current PIN"
          keyboardType="number-pad"
          secureTextEntry
        />
        <Field
          label="New PIN"
          value={newPin}
          onChangeText={value => setNewPin(value.replace(/\D/g, '').slice(0, 4))}
          placeholder="Choose a new PIN"
          keyboardType="number-pad"
          secureTextEntry
        />
        <PrimaryButton
          title="Update PIN"
          onPress={() => {
            setPassword('');
            setNewPin('');
            setScreen('security');
          }}
        />
      </>,
      { onBack: goBack },
    );
  } else if (screen === 'trusted-devices') {
    content = page(
      'TRUSTED DEVICES',
      <>
        <Text style={styles.pageTitle}>Devices signed in</Text>
        <Text style={styles.mutedText}>
          Review devices that have recently accessed your AirLipa account.
        </Text>
        <FeatureRow
          glyph="▤"
          title="This device"
          detail="Android · Last active now"
        />
        <FeatureRow
          glyph="▤"
          title="Previous device"
          detail="iPhone · Last active 3 days ago"
          onPress={() => setScreen('security')}
        />
        <InfoBanner
          title="Not your device?"
          message="Change your PIN and contact support if you don't recognize a device."
        />
      </>,
      { onBack: goBack },
    );
  } else if (screen === 'notifications') {
    content = page(
      'NOTIFICATIONS',
      <>
        <View style={styles.sectionHeader}>
          <View>
            <Text style={styles.pageTitle}>Notifications</Text>
            <Text style={styles.mutedText}>
              {unreadNotifications === 0
                ? 'Stay up to date with your wallet.'
                : `${unreadNotifications} unread`}
            </Text>
          </View>
          <LinkButton
            title="Mark all read"
            busy={notificationsBusy || unreadNotifications === 0}
            onPress={() => handleMarkAllNotificationsRead()}
          />
        </View>
        {notificationsError !== '' && (
          <Text accessibilityRole="alert" style={styles.errorMessage}>
            {notificationsError}
          </Text>
        )}
        {notificationsBusy && notifications.length === 0 ? (
          <View style={styles.notificationLoading}>
            <ActivityIndicator color={colors.ink} />
            <Text style={styles.mutedText}>Loading your notifications…</Text>
          </View>
        ) : notifications.length === 0 ? (
          <EmptyState
            title="You're all caught up"
            message="New payment updates and account messages will appear here."
          />
        ) : (
          notifications.map(item => (
            <NotificationRow
              key={item.id}
              title={item.title}
              detail={item.body}
              time={item.date}
              glyph={item.icon}
              unread={!item.read}
              onPress={() => handleReadNotification(item)}
            />
          ))
        )}
        <SectionHeading title="Preferences" />
        <FeatureRow
          glyph="⚙"
          title="Notification preferences"
          detail="Choose what updates you receive"
          onPress={() => setScreen('preferences')}
        />
      </>,
      { onBack: goBack },
    );
  } else if (screen === 'profile') {
    content = page(
      'YOUR PROFILE',
      <>
        <View style={styles.profileHero}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>N</Text>
          </View>
          <Text style={styles.pageTitle}>{fullName}</Text>
          <Text style={styles.mutedText}>{email}</Text>
          <StatusBadge status="Verified account" />
        </View>
        <FeatureRow
          glyph="◎"
          title="Personal information"
          detail="Name, email address and phone number"
          onPress={() => setScreen('personal-info')}
        />
        <FeatureRow
          glyph="▣"
          title="Wallet & beneficiaries"
          detail="Manage payout accounts and saved people"
          onPress={() => setScreen('wallet')}
        />
        <FeatureRow
          glyph="♧"
          title="Notifications"
          detail="View recent updates"
          onPress={() => setScreen('notifications')}
        />
        <FeatureRow
          glyph="⚙"
          title="Preferences"
          detail="Notifications and language"
          onPress={() => setScreen('preferences')}
        />
        <FeatureRow
          glyph="▤"
          title="Security"
          detail="PIN, biometrics and trusted devices"
          onPress={() => setScreen('security')}
        />
        <FeatureRow
          glyph="?"
          title="Help & support"
          detail="Get help with your account"
          onPress={() => setScreen('help')}
        />
        <FeatureRow
          glyph="i"
          title="Terms & privacy"
          detail="Review AirLipa policies"
          onPress={() => setScreen('terms')}
        />
        <SecondaryButton title="Log out" onPress={() => void handleLogout()} />
      </>,
      { onBack: goBack },
    );
  } else if (screen === 'personal-info') {
    content = page(
      'PERSONAL INFORMATION',
      <>
        <Text style={styles.pageTitle}>Your details</Text>
        <Field
          label="Full name"
          value={fullName}
          onChangeText={setFullName}
          placeholder="Enter your full name"
        />
        <Field
          label="Email address"
          value={email}
          onChangeText={setEmail}
          placeholder="name@example.com"
          keyboardType="email-address"
          autoCapitalize="none"
        />
        <Field
          label="Phone number"
          value={phoneNumber}
          onChangeText={setPhoneNumber}
          placeholder="Enter your phone number"
          keyboardType="phone-pad"
        />
        <InfoBanner
          title="Sandbox profile"
          message="Profile changes are saved to this sandbox account. Phone verification is not performed."
        />
        {profileError !== '' && (
          <Text accessibilityRole="alert" style={styles.errorMessage}>
            {profileError}
          </Text>
        )}
        <PrimaryButton
          title="Save changes"
          busy={apiBusy}
          onPress={() => void handleUpdateProfile()}
        />
      </>,
      { onBack: goBack },
    );
  } else if (screen === 'wallet') {
    content = page(
      'WALLET & BENEFICIARIES',
      <>
        <Text style={styles.pageTitle}>Your wallet</Text>
        <View style={styles.walletCard}>
          <Text style={styles.balanceLabel}>AVAILABLE BALANCE</Text>
          <Text style={styles.balanceAmount}>TZS {balance.toLocaleString('en-US')}</Text>
          <Text style={styles.balanceCaption}>AirLipa wallet ·•• 4821</Text>
        </View>
        <SectionHeading title="Saved beneficiaries" />
        <FeatureRow
          glyph="A"
          title="Asha Mushi"
          detail="NMB Bank · 0123 4567 890"
          onPress={() => startBeneficiary('bank', 'Asha Mushi', { bankKey: 'nmb', account: '0123 4567 890' })}
        />
        <FeatureRow
          glyph="J"
          title="Juma Ally"
          detail="M-PESA · 0754 000 111"
          onPress={() =>
            startBeneficiary('mobile', 'Juma Ally', { providerKey: 'mpesa', number: '0754 000 111' })
          }
        />
        <SecondaryButton title="Add a beneficiary" onPress={() => startBeneficiary(null, '', {})} />
      </>,
      { onBack: goBack },
    );
  } else if (screen === 'preferences') {
    content = page(
      'PREFERENCES',
      <>
        <Text style={styles.pageTitle}>Notifications preferences</Text>
        <Text style={styles.mutedText}>Choose which updates you'd like to receive.</Text>
        <SettingToggle title="Payments and transfers" detail="Receipts and transfer status" />
        <SettingToggle title="Security alerts" detail="Sign-in and account changes" />
        <SettingToggle title="Offers and updates" detail="News about AirLipa features" />
        <FeatureRow
          glyph="◎"
          title="Language / Lugha"
          detail={selectedLanguage}
          onPress={() => setScreen('language')}
        />
      </>,
      { onBack: goBack },
    );
  } else if (screen === 'language') {
    content = page(
      'LANGUAGE / LUGHA',
      <>
        <Text style={styles.pageTitle}>Choose your language</Text>
        <FilterChip
          label="English"
          selected={selectedLanguage === 'English'}
          onPress={() => setSelectedLanguage('English')}
        />
        <FilterChip
          label="Kiswahili"
          selected={selectedLanguage === 'Kiswahili'}
          onPress={() => setSelectedLanguage('Kiswahili')}
        />
        <InfoBanner
          title="Language preference saved"
          message="You can change your language preference at any time."
          tone="success"
        />
      </>,
      { onBack: goBack },
    );
  } else if (screen === 'terms') {
    content = page(
      'TERMS & PRIVACY',
      <>
        <Text style={styles.pageTitle}>Your privacy matters</Text>
        <InfoBanner
          title="Your information is protected"
          message="AirLipa uses your information to provide secure wallet, transfer and bill payment services."
        />
        <SectionHeading title="Account terms" />
        <Text style={styles.bodyText}>
          By using AirLipa, you agree to keep your account details secure, verify recipient information before sending payments, and contact support if you notice activity you don't recognize.
        </Text>
        <SectionHeading title="Privacy" />
        <Text style={styles.bodyText}>
          Your personal information is used to operate your account and help keep payments safe. You can contact support to ask questions about your information.
        </Text>
        <SectionHeading title="Attribution" />
        <Text style={styles.bodyText}>
          Interface icons are from Lucide (lucide.dev), used under the ISC licence.
        </Text>
        <SecondaryButton title="Contact support" onPress={() => setScreen('help')} />
      </>,
      { onBack: goBack },
    );
  } else {
    content = page(
      'HELP & SUPPORT',
      <>
        <Text style={styles.pageTitle}>How can we help?</Text>
        <Text style={styles.mutedText}>Find answers or get in touch with our support team.</Text>
        <FeatureRow glyph="↗" title="Payments and transfers" detail="Help with a payment or transfer" onPress={() => setScreen('transactions')} />
        <FeatureRow glyph="▣" title="Wallet and beneficiaries" detail="Balance, saved payees and payment methods" onPress={() => setScreen('wallet')} />
        <FeatureRow glyph="♧" title="Account and security" detail="Sign-in, PIN and account access" onPress={() => setScreen('security')} />
        <InfoBanner
          title="Support hours"
          message="We're here to help. Send us a message and our support team will get back to you."
        />
        <PrimaryButton title="Contact support" onPress={() => setScreen('notifications')} />
      </>,
      { onBack: goBack },
    );
  }

  const photoScreen = screen === 'splash' || screen === 'welcome';
  const docked = !DOCKLESS_SCREENS.includes(screen);

  return (
    <View style={[styles.app, { paddingTop: photoScreen ? 0 : insets.top }]}>
      <StatusBar barStyle={photoScreen ? 'light-content' : 'dark-content'} />
      {content}
      {docked && (
        <QuickDock
          current={screen}
          onNavigate={target => {
            // A re-tap on the screen the dock is already showing is a no-op; pressing the chip
            // under your own feet should not remount the screen. Every other press navigates, and
            // because a flow's state lives in AppContent rather than inside the screen, walking
            // out of a half-filled form and back through the dock returns the typed values instead
            // of an empty form.
            if (target === screen) {
              return;
            }
            setScreen(target);
          }}
          bottomInset={insets.bottom}
        />
      )}
    </View>
  );
}

function Page({
  title,
  subtitle,
  onBack,
  trailing,
  children,
}: {
  title: string;
  subtitle?: string;
  onBack?: () => void;
  trailing?: ReactNode;
  children: ReactNode;
}) {
  return (
    <View style={styles.page}>
      <View style={styles.header}>
        {onBack ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Go back"
            onPress={onBack}
            style={styles.backButton}>
            <Text style={styles.backArrow}>‹</Text>
          </Pressable>
        ) : (
          <BrandMark />
        )}
        <View style={styles.headerCopy}>
          <Text style={styles.headerTitle}>{title}</Text>
          {subtitle ? <Text style={styles.headerSubtitle}>{subtitle}</Text> : null}
        </View>
        {trailing}
      </View>
      <ScrollView
        contentContainerStyle={styles.pageContent}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}>
        {children}
      </ScrollView>
    </View>
  );
}

function BrandMark() {
  return (
    <View style={styles.brandMark}>
      <Text style={styles.brandDot}>●</Text>
    </View>
  );
}

/**
 * A button that can show it is working.
 *
 * `busy` turns the pressed button into the progress indicator for the action it started: a spinner
 * beside the unchanged label, no second press, and `accessibilityState` telling a screen reader the
 * same thing the spinner tells everyone else. The label never changes, so the button the user pressed
 * is the button they see working.
 */
function PrimaryButton({
  title,
  onPress,
  busy = false,
}: {
  title: string;
  onPress: () => void;
  busy?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ busy, disabled: busy }}
      disabled={busy}
      testID={busy ? 'working-button' : undefined}
      onPress={onPress}
      style={({ pressed }) => [
        styles.primaryButton,
        busy && styles.buttonBusy,
        pressed && !busy && styles.pressed,
      ]}>
      <View style={styles.buttonLabelRow}>
        {busy && <ActivityIndicator size="small" color={colors.surface} />}
        <Text style={styles.primaryButtonText}>{title}</Text>
      </View>
    </Pressable>
  );
}

function SecondaryButton({
  title,
  onPress,
  busy = false,
}: {
  title: string;
  onPress: () => void;
  busy?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ busy, disabled: busy }}
      disabled={busy}
      testID={busy ? 'working-button' : undefined}
      onPress={onPress}
      style={({ pressed }) => [
        styles.secondaryButton,
        busy && styles.buttonBusy,
        pressed && !busy && styles.pressed,
      ]}>
      <View style={styles.buttonLabelRow}>
        {busy && <ActivityIndicator size="small" color={colors.blue} />}
        <Text style={styles.secondaryButtonText}>{title}</Text>
      </View>
    </Pressable>
  );
}

function LinkButton({
  title,
  onPress,
  busy = false,
}: {
  title: string;
  onPress: () => void;
  /** Disabled while it works: the same link pressed twice is two writes, not one. */
  busy?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ busy, disabled: busy }}
      disabled={busy}
      onPress={onPress}
      style={styles.linkButton}>
      {busy && <ActivityIndicator size="small" color={colors.blue} />}
      <Text style={styles.linkText}>{title}</Text>
    </Pressable>
  );
}

const SCRIM_STEPS = 24;

function Scrim() {
  const topCount = Math.round(SCRIM_STEPS * 0.3);
  const bottomCount = SCRIM_STEPS - topCount;
  return (
    <View style={styles.scrimWrap} pointerEvents="none">
      <View style={styles.scrimTop}>
        {Array.from({ length: topCount }, (_, index) => (
          <View
            key={`top-${index}`}
            style={[
              styles.scrimBand,
              { opacity: 0.62 - (index / topCount) * 0.5 },
            ]}
          />
        ))}
      </View>
      <View style={styles.scrimMiddle} />
      <View style={styles.scrimBottom}>
        {Array.from({ length: bottomCount }, (_, index) => (
          <View
            key={`bottom-${index}`}
            style={[
              styles.scrimBand,
              {
                opacity:
                  0.02 + Math.pow(index / (bottomCount - 1), 1.5) * 0.86,
              },
            ]}
          />
        ))}
      </View>
    </View>
  );
}

function AuthShell({
  onBack,
  step,
  children,
}: {
  onBack?: () => void;
  step?: string;
  children: ReactNode;
}) {
  return (
    <View style={styles.authPage}>
      <View style={styles.authTopBar}>
        {onBack ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Go back"
            onPress={onBack}
            style={styles.authBackButton}>
            <Text style={styles.authBackArrow}>‹</Text>
          </Pressable>
        ) : (
          <View style={styles.authTopSpacer} />
        )}
        <Text style={styles.authWordmark}>AirLipa</Text>
        {step ? (
          <Text style={styles.authStep}>{step}</Text>
        ) : (
          <View style={styles.authTopSpacer} />
        )}
      </View>
      <ScrollView
        contentContainerStyle={styles.authContent}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}>
        {children}
      </ScrollView>
    </View>
  );
}

/**
 * Editorial method selector: two uppercase labels over a hairline rule, the active one carrying a
 * clay bar. Deliberately not an OS segmented control or a pill toggle — it reads like a form field
 * caption and stays legible against the paper panel.
 */
function AuthMethodTab({
  active,
  label,
  onSelect,
}: {
  active: boolean;
  label: string;
  onSelect: () => void;
}) {
  return (
    <Pressable
      accessibilityLabel={`Sign in with ${label.toLowerCase()}`}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={onSelect}
      style={styles.authMethodTab}>
      <Text style={[styles.authMethodLabel, active && styles.authMethodLabelActive]}>
        {label.toUpperCase()}
      </Text>
      <View style={[styles.authMethodBar, active && styles.authMethodBarActive]} />
    </Pressable>
  );
}

function AuthField({
  label,
  value,
  onChangeText,
  placeholder,
  keyboardType,
  secureTextEntry,
  autoCapitalize,
}: {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  placeholder?: string;
  keyboardType?: 'default' | 'email-address' | 'number-pad' | 'phone-pad';
  secureTextEntry?: boolean;
  autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
}) {
  const [focused, setFocused] = useState(false);
  return (
    <View style={styles.authField}>
      <Text style={styles.authFieldLabel}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        autoCapitalize={autoCapitalize}
        keyboardType={keyboardType}
        onBlur={() => setFocused(false)}
        onChangeText={onChangeText}
        onFocus={() => setFocused(true)}
        placeholder={placeholder}
        placeholderTextColor={colors.muted}
        secureTextEntry={secureTextEntry}
        style={[styles.authInput, focused && styles.authInputFocused]}
        value={value}
      />
    </View>
  );
}

function AuthPrimaryButton({
  title,
  onPress,
  busy = false,
}: {
  title: string;
  onPress: () => void;
  busy?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ busy, disabled: busy }}
      disabled={busy}
      testID={busy ? 'working-button' : undefined}
      onPress={onPress}
      style={({ pressed }) => [
        styles.authPrimaryButton,
        busy && styles.buttonBusy,
        pressed && !busy && styles.pressed,
      ]}>
      <View style={styles.buttonLabelRow}>
        {busy && <ActivityIndicator size="small" color={colors.surface} />}
        <Text style={styles.authPrimaryButtonText}>{title}</Text>
      </View>
    </Pressable>
  );
}

function AuthGhostButton({
  title,
  onPress,
}: {
  title: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      onPress={onPress}
      style={({ pressed }) => [
        styles.authGhostButton,
        pressed && styles.pressed,
      ]}>
      <Text style={styles.authGhostButtonText}>{title}</Text>
    </Pressable>
  );
}

function AuthLink({ title, onPress }: { title: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      onPress={onPress}
      style={styles.authLink}>
      <Text style={styles.authLinkText}>{title}</Text>
    </Pressable>
  );
}

function AuthNote({ title, message }: { title: string; message: string }) {
  return (
    <View style={styles.authNote}>
      <Text style={styles.authNoteTitle}>{title}</Text>
      <Text style={styles.authNoteMessage}>{message}</Text>
    </View>
  );
}

function Field({
  label,
  value,
  onChangeText,
  placeholder,
  keyboardType,
  secureTextEntry,
  autoCapitalize,
  multiline,
}: {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  placeholder?: string;
  keyboardType?: 'default' | 'email-address' | 'number-pad' | 'phone-pad';
  secureTextEntry?: boolean;
  autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
  multiline?: boolean;
}) {
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        autoCapitalize={autoCapitalize}
        keyboardType={keyboardType}
        multiline={multiline}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors.muted}
        secureTextEntry={secureTextEntry}
        style={[styles.input, multiline && styles.multilineInput]}
        value={value}
      />
    </View>
  );
}

/**
 * Top-up sources offered in the app. Tiles, not a text field: the set is closed (these are the
 * licences the app can actually settle against) and a mistyped provider in a money flow costs the
 * user more than a tap does.
 *
 * `logo` is the operator's own mark, pre-cut to one plate size in `assets/providers/` - the sources
 * arrive as a wide wordmark, an app icon and two flat squares, so they are trimmed and centred on a
 * rounded plate of their own background colour before they reach the bundle. That also means the
 * selection state is NOT painted in brand colours: an orange HaloPesa tile and a yellow Mix tile
 * would each need a different "selected" colour, and the ring would stop meaning "chosen". Selection
 * is always the app's own green.
 *
 * Brand marks are used on the assumption the app has partner permission to show them. They stay on
 * screen: PD-02 in src/protectedPayment/share.ts still rejects institution names in anything that
 * leaves the device.
 */
type DepositProviderKey = 'airtel' | 'mpesa' | 'mixbyyas' | 'halopesa';

const DEPOSIT_PROVIDERS: Array<{
  key: DepositProviderKey;
  name: string;
  logo: number;
}> = [
  { key: 'airtel', name: 'Airtel Money', logo: require('./assets/providers/airtel-money.png') },
  { key: 'mpesa', name: 'M-PESA', logo: require('./assets/providers/mpesa.png') },
  { key: 'mixbyyas', name: 'Mix by YAS', logo: require('./assets/providers/mixx-by-yas.png') },
  { key: 'halopesa', name: 'HaloPesa', logo: require('./assets/providers/halopesa.png') },
];

type TransferChannel = 'mobile' | 'bank';
type TransferBankKey = 'nmb' | 'crdb' | 'nbc' | 'stanbic' | 'kcb' | 'azania';

/**
 * The banks a transfer can be sent to.
 *
 * Six, not thirty: a picker that needs a search box is a search box. Every name here must also appear
 * in `INSTITUTION_TOKENS`, because a destination the user can choose is a destination that must not
 * leak into a receipt they forward to someone else.
 *
 * `short` is what the monogram tile prints - these institutions are known by their acronym, and a
 * letter tile is honest about being a stand-in where no artwork is licensed.
 */
const TRANSFER_BANKS: Array<{ key: TransferBankKey; name: string; short: string; tint: string }> = [
  { key: 'nmb', name: 'NMB Bank', short: 'NMB', tint: '#0B4EA2' },
  { key: 'crdb', name: 'CRDB Bank', short: 'CRDB', tint: '#B3261E' },
  { key: 'nbc', name: 'National Bank of Commerce', short: 'NBC', tint: '#123A6B' },
  { key: 'stanbic', name: 'Stanbic Bank', short: 'STB', tint: '#0A5CA8' },
  { key: 'kcb', name: 'KCB Bank', short: 'KCB', tint: '#0A6B3C' },
  { key: 'azania', name: 'Azania Bank', short: 'AZN', tint: '#5B2A86' },
];

const TRANSFER_LIMITS = { min: 1000, max: 5_000_000 };

/**
 * What a transfer costs, by destination kind. A bank payment is a flat charge; a move into a mobile
 * wallet is proportional to what moves, so the fee is recomputed as the amount is typed rather than
 * printed as a constant nobody can check.
 */
function transferFee(channel: TransferChannel, amount: number): number {
  if (amount <= 0) {
    return 0;
  }
  if (channel === 'bank') {
    return 500;
  }
  return Math.min(1200, Math.max(50, Math.round(amount / 100)));
}

/** Account numbers are read in groups of four; the state stays digits-only like every other field. */
function formatAccountNumber(value: string): string {
  return value
    .replace(/\D/g, '')
    .slice(0, 20)
    .replace(/(\d{4})(?=\d)/g, '$1 ')
    .trim();
}

/**
 * Destination tabs: mobile wallet or bank account.
 *
 * A tab rather than two cards, because the choice is exclusive and binary, and because the fields
 * below change shape - the control has to read as "pick one lane", not "pick one of four things".
 */
function ChannelTabs({
  channel,
  onSelect,
}: {
  channel: TransferChannel;
  onSelect: (next: TransferChannel) => void;
}) {
  const tabs: Array<{ key: TransferChannel; label: string; icon: string }> = [
    { key: 'mobile', label: 'Mobile money', icon: 'phone' },
    { key: 'bank', label: 'Bank account', icon: 'bank' },
  ];
  return (
    <View style={styles.channelTabs} testID="send-channel-tabs">
      {tabs.map(tab => {
        const active = tab.key === channel;
        return (
          <Pressable
            accessibilityLabel={tab.label}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            key={tab.key}
            onPress={() => onSelect(tab.key)}
            style={({ pressed }) => [
              styles.channelTab,
              active && styles.channelTabActive,
              pressed && styles.pressed,
            ]}
          >
            <Icon name={tab.icon} size={17} tone={active ? colors.blue : colors.muted} />
            <Text style={[styles.channelTabLabel, active && styles.channelTabLabelActive]}>
              {tab.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/**
 * The bank selector.
 *
 * Inlined rather than modal: this is a six-item decision the user should be able to back out of with
 * the same thumb, and a sheet would take the destination off screen at the exact moment it is being
 * chosen. The list closes itself on selection so the form below stays visible.
 */
function BankPicker({
  selected,
  onSelect,
}: {
  selected: TransferBankKey | null;
  onSelect: (key: TransferBankKey) => void;
}) {
  const [open, setOpen] = useState(false);
  const chosen = TRANSFER_BANKS.find(item => item.key === selected) ?? null;
  return (
    <View style={styles.field} testID="send-bank-picker">
      <Text style={styles.fieldLabel}>Bank</Text>
      <Pressable
        accessibilityLabel="Select a bank"
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(value => !value)}
        style={({ pressed }) => [
          styles.bankTrigger,
          chosen !== null && styles.bankTriggerFilled,
          open && styles.bankTriggerOpen,
          pressed && styles.pressed,
        ]}
      >
        {chosen !== null ? (
          <View style={styles.bankChosen}>
            <Text style={styles.bankTriggerText}>{chosen.name}</Text>
          </View>
        ) : (
          <Text style={styles.bankTriggerPlaceholder}>Choose where the money is going</Text>
        )}
        <View
          style={[
            styles.bankChevron,
            open && { transform: [{ rotate: '90deg' }] },
          ]}
        >
          <Icon name="chevron" size={15} tone={colors.muted} />
        </View>
      </Pressable>
      {open && (
        <View style={styles.bankList} testID="send-bank-list">
          {TRANSFER_BANKS.map((bank, index) => {
            const active = bank.key === selected;
            return (
              <Pressable
                accessibilityLabel={bank.name}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                key={bank.key}
                onPress={() => {
                  onSelect(bank.key);
                  setOpen(false);
                }}
                style={({ pressed }) => [
                  styles.bankRow,
                  // The list rounds off below this row, so its divider would sit on the curve.
                  index === TRANSFER_BANKS.length - 1 && styles.bankRowLast,
                  active && styles.bankRowActive,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={[styles.bankMark, { backgroundColor: bank.tint }]}>{bank.short}</Text>
                <Text style={styles.bankRowName}>{bank.name}</Text>
                {active ? (
                  <Icon name="check" size={15} tone={colors.blue} />
                ) : (
                  <View style={styles.bankRowTail} />
                )}
              </Pressable>
            );
          })}
        </View>
      )}
    </View>
  );
}

/**
 * The destination, as it will be charged: mark, name, where it lands.
 *
 * Carried through steps 2 to 4 so the amount is never typed against an empty screen - the question a
 * transfer screen has to keep answering is 'to whom'.
 */
function DestinationChip({
  name,
  mark,
  detail,
}: {
  name: string;
  mark: { logo?: number; monogram?: string; tint?: string; name: string };
  detail: string;
}) {
  return (
    <View style={styles.destinationChip} testID="send-destination-chip">
      {mark.logo !== undefined ? (
        <Image
          accessibilityLabel={`${mark.name} logo`}
          resizeMode="contain"
          source={mark.logo}
          style={styles.destinationLogo}
          testID="send-destination-logo"
        />
      ) : (
        <Text style={[styles.destinationMark, { backgroundColor: mark.tint ?? colors.navy }]}>
          {mark.monogram ?? '?'}
        </Text>
      )}
      <View style={styles.destinationCopy}>
        <Text style={styles.destinationName}>{name}</Text>
        <Text style={styles.destinationDetail}>{detail}</Text>
      </View>
    </View>
  );
}

function ProviderPicker({
  selected,
  onSelect,
  label = 'Money from',
  testID = 'deposit-providers',
}: {
  selected: DepositProviderKey | null;
  onSelect: (key: DepositProviderKey) => void;
  /** Whose wallet it is: the same four logos answer 'coming from' on a top-up and 'going to' here. */
  label?: string;
  testID?: string;
}) {
  return (
    <View testID={testID}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <View style={styles.providerGrid}>
        {DEPOSIT_PROVIDERS.map(provider => {
          const active = provider.key === selected;
          return (
            <Pressable
              accessibilityLabel={provider.name}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              key={provider.key}
              onPress={() => onSelect(provider.key)}
              style={({ pressed }) => [
                styles.providerTile,
                active && styles.providerTileActive,
                pressed && styles.pressed,
              ]}
            >
              {/* The mark carries the brand and the name below carries the word, because a plate
                  resized to 60pt is not always legible on its own (HaloPesa's wordmark is a wide
                  band). The image is decorative: the tile's own accessibilityLabel already names it. */}
              <Image
                accessibilityElementsHidden
                key={provider.key}
                resizeMode="contain"
                source={provider.logo}
                style={styles.providerLogo}
              />
              <Text style={[styles.providerName, active && styles.providerNameActive]}>
                {provider.name}
              </Text>
              {active && (
                <View style={styles.providerBadge}>
                  <Icon name="check" size={10} tone={colors.surface} />
                </View>
              )}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function AmountField({
  value,
  onChangeText,
  note,
  presets,
}: {
  value: string;
  onChangeText: (value: string) => void;
  note?: string;
  /** Quick-fill amounts. Omitted where no preset is honest (fees depend on the bill, not on us). */
  presets?: number[];
}) {
  const [focused, setFocused] = useState(false);
  // Callers keep digits-only state because every validator does `replace(/\D/g, '')`; only the display
  // groups, so "50000" reads as "50,000". The caret is pinned to the end after each reformat, which
  // is also what typing into an empty field wants.
  const digits = value.replace(/\D/g, '');
  const grouped = digits === '' ? '' : Number(digits).toLocaleString('en-US');
  return (
    <View style={styles.amountField}>
      <Text style={styles.fieldLabel}>Amount</Text>
      <View style={[styles.amountInputRow, focused && styles.amountInputRowFocused]}>
        <Text style={styles.currencyMark}>TZS</Text>
        <TextInput
          accessibilityLabel="Amount in Tanzanian shillings"
          keyboardType="number-pad"
          onBlur={() => setFocused(false)}
          onChangeText={inputValue => onChangeText(inputValue.replace(/\D/g, ''))}
          onFocus={() => setFocused(true)}
          placeholder="0"
          placeholderTextColor={colors.muted}
          selection={{ start: grouped.length, end: grouped.length }}
          style={styles.amountInput}
          value={grouped}
        />
      </View>
      {focused && digits !== '' && (
        // Spoken form: the fastest way to catch the missing zero before the review screen does.
        <Text style={styles.amountReadout}>{grouped} shillings</Text>
      )}
      {presets !== undefined && presets.length > 0 && (
        <View style={styles.amountPresets}>
          {presets.map(preset => {
            const active = digits === String(preset);
            return (
              <Pressable
                accessibilityLabel={`TZS ${preset.toLocaleString('en-US')}`}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                key={preset}
                onPress={() => onChangeText(String(preset))}
                style={({ pressed }) => [
                  styles.amountPreset,
                  active && styles.amountPresetActive,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={[styles.amountPresetText, active && styles.amountPresetTextActive]}>
                  {preset / 1000}K
                </Text>
              </Pressable>
            );
          })}
        </View>
      )}
      <Text style={styles.helperText}>{note ?? 'Available balance: TZS 482,500'}</Text>
    </View>
  );
}

function InfoBanner({
  title,
  message,
  tone = 'info',
}: {
  title: string;
  message: string;
  tone?: 'info' | 'success' | 'warning';
}) {
  const bannerStyle =
    tone === 'success'
      ? styles.infoBannerSuccess
      : tone === 'warning'
        ? styles.infoBannerWarning
        : styles.infoBanner;
  const titleStyle =
    tone === 'success'
      ? styles.infoTitleSuccess
      : tone === 'warning'
        ? styles.infoTitleWarning
        : styles.infoTitle;
  return (
    <View style={[styles.infoBannerBase, bannerStyle]}>
      <Text style={[styles.infoIcon, titleStyle]}>i</Text>
      <View style={styles.infoCopy}>
        <Text style={[styles.infoTitle, titleStyle]}>{title}</Text>
        <Text style={styles.infoMessage}>{message}</Text>
      </View>
    </View>
  );
}

/**
 * A summary row: label, value, and an optional brand mark to show in place of naming the operator.
 * The third slot is optional rather than a union of two tuple shapes, because `row.length > 2` does
 * not narrow a union - TypeScript still reports `row[2]` as possibly undefined.
 */
type SummaryMark = {
  /** Bundled artwork, for the four wallet operators. */
  logo?: number;
  /** Letters in a tinted tile, for institutions with no licensed mark to ship. */
  monogram?: string;
  tint?: string;
  name: string;
};
type SummaryRow = [string, string, SummaryMark?];

function SummaryLine({
  label,
  value,
  strong,
  logo,
  logoName,
  monogram,
  tint,
}: {
  label: string;
  value: string;
  strong?: boolean;
  logo?: number;
  logoName?: string;
  monogram?: string;
  tint?: string;
}) {
  return (
    <View style={[styles.summaryLine, strong && styles.summaryLineStrong]}>
      <Text style={[styles.summaryLabel, strong && styles.summaryStrong]}>{label}</Text>
      <View style={styles.summaryValueGroup}>
        {/* A brand mark beats the operator's name here: the row is about which wallet, and the logo
            is what the user matched on the previous screen. The name stays as the accessible label,
            because a screen reader cannot see a logo. */}
        {logo !== undefined ? (
          <Image
            accessibilityLabel={`${logoName} logo`}
            resizeMode="contain"
            source={logo}
            style={styles.summaryLogo}
            testID="summary-logo"
          />
        ) : monogram !== undefined ? (
          // Same slot as the logo, so a bank row and a wallet row line up. The institution's name is
          // on the row's value already; the tile is the mark, not the label.
          <Text
            style={[styles.summaryMonogram, tint ? { backgroundColor: tint } : null]}
            testID="summary-monogram"
          >
            {monogram}
          </Text>
        ) : null}
        <Text style={[styles.summaryValue, strong && styles.summaryStrong]}>{value}</Text>
      </View>
    </View>
  );
}

function SummaryCard({ rows }: { rows: SummaryRow[] }) {
  return (
    <View style={styles.summaryCard}>
      {rows.map((row, index) => (
        <SummaryLine
          key={`${row[0]}-${index}`}
          label={row[0]}
          value={row[1]}
          strong={index === rows.length - 1}
          logo={row[2]?.logo}
          logoName={row[2]?.name}
          monogram={row[2]?.monogram}
          tint={row[2]?.tint}
        />
      ))}
    </View>
  );
}

function SectionHeading({
  title,
  action,
  onAction,
}: {
  title: string;
  action?: string;
  onAction?: () => void;
}) {
  return (
    <View style={styles.sectionHeader}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {action && onAction ? (
        <LinkButton title={action} onPress={onAction} />
      ) : null}
    </View>
  );
}

function StepLabel({
  step,
  total,
  label,
}: {
  step: string;
  total: string;
  label: string;
}) {
  const current = Number(step) || 0;
  const count = Number(total) || 0;
  return (
    <View style={styles.stepHead}>
      {/* The fraction says where you are; the track says how much is left, which is the part a user
          reads without stopping to divide. Four steps of a payment is worth showing. */}
      <View
        accessibilityLabel={`Step ${current} of ${count}`}
        style={styles.stepTrack}
        testID="step-progress"
      >
        {Array.from({ length: count }, (_, index) => (
          <View key={index} style={[styles.stepPip, index < current && styles.stepPipOn]} />
        ))}
      </View>
      {/* The fraction is deliberately absent: the header directly above it already reads
          '1 / 4 · RECIPIENT', and printing the same pair twice made the top of the screen look like a
          bug. The track carries the position, these words carry the name of the step. */}
      <Text style={styles.stepLabel}>{label.toUpperCase()}</Text>
    </View>
  );
}

/**
 * Interface icons: Lucide (ISC licence), drawn through react-native-svg.
 *
 * Every icon is imported from its OWN module (`lucide-react-native/icons/house`) and never from the
 * package barrel. The barrel re-exports roughly 1700 icon modules and Metro does not tree-shake
 * them, so a probe build of six icons measured 5.43 MB through the barrel against 2.02 MB through
 * deep imports. Adding an icon means adding one import line and one table entry.
 *
 * `react-native-svg` is a native module: this app now needs a real rebuild (plus `pod install` on
 * iOS), not just a Metro reload.
 *
 * Lucide writes its own name into the rendered SVG (`className="lucide lucide-house"`), which is how
 * the tests assert that the RIGHT icon is on screen rather than merely some icon.
 */
export const ICONS: Record<string, typeof House> = {
  home: House,
  card: CreditCard,
  chat: MessageCircle,
  user: User,
  bell: Bell,
  eye: Eye,
  eyeOff: EyeOff,
  deposit: CircleArrowDown,
  withdraw: CircleArrowUp,
  send: Send,
  receipt: ReceiptText,
  shield: ShieldCheck,
  grid: LayoutGrid,
  clock: Clock,
  lock: Lock,
  sliders: SlidersHorizontal,
  check: Check,
  chevron: ChevronRight,
  close: X,
  wallet: Wallet,
  sparkle: Sparkles,
  help: CircleQuestionMark,
  terms: ScrollText,
  share: Share2,
  download: FileDown,
  // The two destination kinds of the send flow. `bank` is a classical portico because a building is
  // what a bank account means to a user; `phone` is the handset the wallet actually lives on.
  bank: Landmark,
  phone: Smartphone,
};

/** Which of the old placeholder characters map onto an icon. Letters stay letters when they are
 * monograms (Asha, Juma): rendering a person's initial as a pictogram would misrepresent it. */
const GLYPH_ICONS: Record<string, string> = {
  '♧': 'bell',
  '▤': 'card',
  '▣': 'receipt',
  '⚙': 'sliders',
  '◎': 'user',
  '↗': 'send',
  '◷': 'clock',
  '◇': 'shield',
  '↓': 'deposit',
  '↑': 'withdraw',
  '⊞': 'grid',
  '▦': 'grid',
  '⌂': 'home',
  '◫': 'chat',
  '☺': 'user',
  '✕': 'close',
  '✓': 'check',
  '✦': 'sparkle',
  '?': 'help',
  i: 'terms',
};

function Icon({
  name,
  size = 22,
  tone = colors.ink,
  style,
}: {
  name: string;
  size?: number;
  tone?: string;
  style?: object;
}) {
  const Glyph = ICONS[name];
  if (!Glyph) {
    // A name with no icon is a bug in the table. Render nothing rather than a wrong pictogram, and
    // say so in development: the empty chip is easy to spot in review.
    if (__DEV__) {
      console.warn('no Lucide icon mapped for "' + name + '"');
    }
    return null;
  }
  return (
    <Glyph
      testID="icon"
      accessibilityElementsHidden
      size={size}
      color={tone}
      // Lucide draws 2px on a 24px grid; at tab and row sizes that reads heavy next to this app's
      // type, so one weight is chosen here and every icon inherits it.
      strokeWidth={1.75}
      style={style}
    />
  );
}

function FeatureRow({
  glyph,
  title,
  detail,
  onPress,
}: {
  glyph: string;
  title: string;
  detail: string;
  onPress?: () => void;
}) {
  const icon = GLYPH_ICONS[glyph];
  const contents = (
    <>
      <View style={styles.featureGlyphWrap}>
        {icon ? (
          <Icon name={icon} size={21} tone={colors.blue} />
        ) : (
          <Text style={styles.featureGlyph}>{glyph}</Text>
        )}
      </View>
      <View style={styles.featureCopy}>
        <Text style={styles.rowTitle}>{title}</Text>
        <Text style={styles.rowDetail}>{detail}</Text>
      </View>
      {onPress ? <Text style={styles.chevron}>›</Text> : null}
    </>
  );
  if (!onPress) {
    return <View style={styles.featureRow}>{contents}</View>;
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      onPress={onPress}
      style={({ pressed }) => [styles.featureRow, pressed && styles.pressed]}>
      {contents}
    </Pressable>
  );
}

const PLOT_HEIGHT = 128;
const AXIS_HEIGHT = 24;
const LINE_WIDTH = 2.5;
const AREA_SLABS = 26;
const CURVE_SAMPLES = 12;

/**
 * The day an entry belongs to. Fresh entries carry the label 'Just now', which is right next to a
 * timestamp and wrong on an axis: it would stand as its own period beside 'Today'.
 */
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Midnight, so the comparison counts calendar days rather than 24-hour periods. */
function startOfDay(value: Date) {
  return new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
}

function dayLabel(date: string, at?: string) {
  if (at) {
    const when = new Date(at);
    if (!Number.isNaN(when.getTime())) {
      // After midnight a 'Just now' entry is yesterday's point. The label follows the clock, not
      // the string that was written when the payment was made.
      const daysAgo = Math.round((startOfDay(new Date()) - startOfDay(when)) / 86_400_000);
      if (daysAgo === 0) {
        return 'Today';
      }
      if (daysAgo === 1) {
        return 'Yesterday';
      }
      return `${when.getDate()} ${MONTH_SHORT[when.getMonth()]}`;
    }
  }
  const head = date.split(',')[0].trim();
  return /^just now$/i.test(head) ? 'Today' : head;
}

/** Compact tick label: 47500 -> 48k. Full figures stay in the callout, the readout and the rows. */
function shortAmount(value: number) {
  if (value >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(value % 1_000_000 === 0 ? 0 : 1)}M`;
  }
  return value >= 1000 ? `${Math.round(value / 1000)}k` : String(value);
}

/** One Catmull-Rom segment at parameter t. */
function rom(p0: number, p1: number, p2: number, p3: number, t: number) {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

/**
 * Samples a smooth path through the plotted points.
 *
 * A charting library draws a curve by evaluating many short segments, so that is what happens here:
 * the real points stay the only inputs, and everything between them is interpolation of those
 * values, never invented data. Endpoints are duplicated so the curve starts and ends exactly on the
 * first and last recorded day.
 */
function curveSamples(
  points: Array<{ x: number; y: number }>,
  perSpan: number,
): Array<{ x: number; y: number }> {
  if (points.length <= 1) {
    return points.slice();
  }
  if (points.length === 2) {
    return Array.from({ length: perSpan + 1 }, (_, index) => {
      const t = index / perSpan;
      return {
        x: points[0].x + t * (points[1].x - points[0].x),
        y: points[0].y + t * (points[1].y - points[0].y),
      };
    });
  }
  const path = [points[0], ...points, points[points.length - 1]];
  const curve: Array<{ x: number; y: number }> = [];
  for (let index = 1; index < path.length - 2; index += 1) {
    const p0 = path[index - 1];
    const p1 = path[index];
    const p2 = path[index + 1];
    const p3 = path[index + 2];
    for (let step = 0; step < perSpan; step += 1) {
      const t = step / perSpan;
      curve.push({
        x: rom(p0.x, p1.x, p2.x, p3.x, t),
        y: rom(p0.y, p1.y, p2.y, p3.y, t),
      });
    }
  }
  curve.push(points[points.length - 1]);
  return curve;
}

/**
 * Outgoing money per recorded day, drawn as a line.
 *
 * react-native-svg would make this easy, but it is a native module and this pilot has stayed
 * native-free, so the line is built the way RN allows: one rotated View per segment (length and
 * angle from the two endpoints, rotated about its own centre) over a filled area made of narrow
 * slabs. Everything is derived from the transaction list — days with no recorded spending are not
 * invented, and the axis carries real values rather than decoration.
 *
 * The plot is measured with onLayout so the geometry matches the device. The initial width comes
 * from the window dimensions so the first paint is already correct rather than collapsed.
 */
function SpendingChart({ transactions }: { transactions: Transaction[] }) {
  const [plotWidth, setPlotWidth] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);

  const outgoing = transactions.filter(item =>
    ['sent', 'bill', 'withdrawal'].includes(item.kind),
  );
  const totalOut = outgoing.reduce((sum, item) => sum + item.amount, 0);
  const totalIn = transactions
    .filter(item => item.kind === 'received' || item.kind === 'deposit')
    .reduce((sum, item) => sum + item.amount, 0);

  const buckets: Array<[string, number]> = [];
  outgoing.forEach(item => {
    const day = dayLabel(item.date, item.at);
    const at = buckets.findIndex(([label]) => label === day);
    if (at === -1) {
      buckets.push([day, item.amount]);
    } else {
      buckets[at] = [day, buckets[at][1] + item.amount];
    }
  });
  // The list is newest-first; a time axis reads left to right, oldest to newest.
  const series = buckets.slice(0, 6).reverse();
  const peak = Math.max(1, ...series.map(([, value]) => value));

  const innerWidth =
    plotWidth > 0
      ? plotWidth
      : Math.max(220, WindowDimensions.get('window').width - 84);
  const padLeft = 30;
  const padRight = 8;
  const padTop = 26;
  const padBottom = 6;
  const lineSpan = PLOT_HEIGHT - padTop - padBottom;
  const span = innerWidth - padLeft - padRight;
  const count = series.length;

  const pointAt = (index: number) => {
    const [day, value] = series[index];
    const x = count === 1 ? padLeft + span / 2 : padLeft + (index * span) / (count - 1);
    return { day, value, x, y: padTop + lineSpan - (value / peak) * lineSpan };
  };
  const points = series.map((_, index) => pointAt(index));

  const curve = curveSamples(points, CURVE_SAMPLES);
  const segments = curve.slice(0, -1).map((point, index) => {
    const next = curve[index + 1];
    const dx = next.x - point.x;
    const dy = next.y - point.y;
    const length = Math.sqrt(dx * dx + dy * dy);
    return {
      key: index,
      left: (point.x + next.x) / 2 - length / 2,
      top: (point.y + next.y) / 2 - LINE_WIDTH / 2,
      length,
      angle: (Math.atan2(dy, dx) * 180) / Math.PI,
    };
  });

  // y of the curve at an arbitrary x, so the fill hugs the line rather than the chords.
  const yAtX = (atX: number) => {
    if (curve.length <= 1) {
      return curve.length ? curve[0].y : padTop + lineSpan;
    }
    for (let index = 0; index < curve.length - 1; index += 1) {
      const a = curve[index];
      const b = curve[index + 1];
      if (atX <= a.x) {
        return a.y;
      }
      if (atX >= a.x && atX <= b.x) {
        const t = (atX - a.x) / (b.x - a.x || 1);
        return a.y + t * (b.y - a.y);
      }
    }
    return curve[curve.length - 1].y;
  };
  const slabWidth = span / AREA_SLABS;
  const area = Array.from({ length: AREA_SLABS }, (_, index) => {
    const atX = padLeft + (index + 0.5) * slabWidth;
    const y = yAtX(atX);
    return {
      key: index,
      left: padLeft + index * slabWidth,
      top: y,
      height: Math.max(0, PLOT_HEIGHT - padBottom - y),
    };
  });

  const ticks = [peak, peak / 2, 0];
  // Movement against the previous recorded day. Only stated when both days carry a real amount.
  const latest = points[count - 1];
  const prior = count > 1 ? points[count - 2] : null;
  const delta =
    prior && prior.value > 0
      ? Math.round(((latest.value - prior.value) / prior.value) * 100)
      : null;
  const busiest = points.reduce(
    (best, point, index) => (point.value > points[best].value ? index : best),
    0,
  );
  const chosen = picked === null ? null : points[picked];

  const categories: Array<[string, string]> = [
    ['Sent', 'sent'],
    ['Bills', 'bill'],
    ['Withdrawn', 'withdrawal'],
  ];
  const tints: Record<string, string> = {
    Sent: colors.blue,
    Bills: colors.clay,
    Withdrawn: colors.amber,
  };
  const legend = categories
    .map(([label, kind]) => [
      label,
      outgoing
        .filter(item => item.kind === kind)
        .reduce((sum, item) => sum + item.amount, 0),
      tints[label],
    ] as [string, number, string])
    .filter(([, value]) => value > 0);

  return (
    <View style={styles.chartCard}>
      <View style={styles.chartHead}>
        <View style={styles.chartHeadText}>
          <Text style={styles.chartKicker}>
            {chosen === null ? 'SPENDING' : chosen.day.toUpperCase()}
          </Text>
          <Text style={styles.chartTotal}>
            TZS {(chosen === null ? totalOut : chosen.value).toLocaleString('en-US')}
          </Text>
          <Text style={styles.chartSub}>
            {chosen === null
              ? `${outgoing.length} payment${outgoing.length === 1 ? '' : 's'} out · last ${
                  count
                } recorded day${count === 1 ? '' : 's'}`
              : `${outgoing.filter(item => dayLabel(item.date, item.at) === chosen.day).length} payment${
                  outgoing.filter(item => dayLabel(item.date, item.at) === chosen.day).length === 1
                    ? ''
                    : 's'
                } on this day`}
          </Text>
        </View>
        <View style={styles.chartHeadSide}>
          {delta !== null && chosen === null && (
            <View
              style={[
                styles.chartDelta,
                delta <= 0 ? styles.chartDeltaDown : styles.chartDeltaUp,
              ]}>
              <Text
                style={[
                  styles.chartDeltaText,
                  delta <= 0 ? styles.chartDeltaTextDown : styles.chartDeltaTextUp,
                ]}>
                {delta <= 0 ? '↓' : '↑'} {Math.abs(delta)}% vs {prior?.day.toLowerCase()}
              </Text>
            </View>
          )}
          <View style={styles.chartInPill}>
            <Text style={styles.chartInGlyph}>↓</Text>
            <Text style={styles.chartInText}>TZS {shortAmount(totalIn)} in</Text>
          </View>
          {chosen !== null && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="All days"
              onPress={() => setPicked(null)}
              style={({ pressed }) => [styles.chartReset, pressed && styles.pressed]}>
              <Text style={styles.chartResetText}>ALL DAYS</Text>
            </Pressable>
          )}
        </View>
      </View>

      {totalOut === 0 ? (
        <Text style={styles.chartEmpty}>
          Nothing has left the wallet yet. The line starts as you pay.
        </Text>
      ) : (
        <>
          <View
            style={[styles.chartPlot, { height: PLOT_HEIGHT + AXIS_HEIGHT }]}
            onLayout={event => setPlotWidth(event.nativeEvent.layout.width)}>
            {ticks.map((tick, index) => (
              <View
                key={tick}
                pointerEvents="none"
                style={[
                  styles.chartTick,
                  { top: padTop + lineSpan - (tick / peak) * lineSpan },
                  index === ticks.length - 1 && styles.chartTickBase,
                ]}>
                <Text style={styles.chartTickText}>{shortAmount(Math.round(tick))}</Text>
                <View
                  style={[
                    styles.chartTickLine,
                    index === ticks.length - 1 && styles.chartTickLineBase,
                  ]}
                />
              </View>
            ))}

            <View pointerEvents="none" style={styles.chartLayer}>
              {area.map(slab => (
                <View
                  key={slab.key}
                  testID={`chart-area-${slab.key}`}
                  style={[
                    styles.chartAreaSlab,
                    { left: slab.left, top: slab.top, height: slab.height, width: slabWidth + 1 },
                  ]}>
                  <View style={styles.chartAreaDepth} />
                </View>
              ))}
            </View>

            <View pointerEvents="none" style={styles.chartLayer}>
              {segments.map(segment => (
                <View
                  key={segment.key}
                  testID={`chart-segment-${segment.key}`}
                  style={[
                    styles.chartSegment,
                    {
                      left: segment.left,
                      top: segment.top,
                      width: segment.length,
                      transform: [{ rotate: `${segment.angle}deg` }],
                    },
                  ]}
                />
              ))}
            </View>

            {picked === null && (
              <View
                pointerEvents="none"
                style={[
                  styles.chartCallout,
                  {
                    left: Math.min(
                      Math.max(points[busiest].x - 34, padLeft - 22),
                      innerWidth - 78,
                    ),
                    top: points[busiest].y - 24,
                  },
                ]}>
                <Text style={styles.chartCalloutText}>
                  TZS {shortAmount(points[busiest].value)}
                </Text>
              </View>
            )}

            {points.map((point, index) => (
              <Pressable
                key={point.day}
                accessibilityRole="button"
                accessibilityLabel={`Spending on ${point.day}: TZS ${point.value.toLocaleString(
                  'en-US',
                )}`}
                onPress={() => setPicked(current => (current === index ? null : index))}
                hitSlop={8}
                testID={`chart-point-${point.day}`}
                style={[styles.chartDotHit, { left: point.x - 12, top: point.y - 12 }]}>
                <View
                  style={[
                    styles.chartDot,
                    picked === index && styles.chartDotActive,
                    index === busiest && picked === null && styles.chartDotPeak,
                  ]}
                />
              </Pressable>
            ))}

            {points.map(point => (
              <Text
                key={`${point.day}-axis`}
                pointerEvents="none"
                style={[
                  styles.chartAxisLabel,
                  { left: Math.min(Math.max(point.x - 26, 0), innerWidth - 52) },
                ]}>
                {point.day}
              </Text>
            ))}
          </View>

          <View style={styles.chartLegend}>
            {legend.map(([label, value, tint]) => (
              <View key={label} style={styles.legendItem}>
                <View style={[styles.legendDot, { backgroundColor: tint }]} />
                <Text style={styles.legendLabel}>
                  {label} {Math.round((value / totalOut) * 100)}%
                </Text>
              </View>
            ))}
          </View>
        </>
      )}
    </View>
  );
}

/** Grouped by the day the entry carries, so the list reads as a timeline. */
function ActivityCard({
  items,
  onSelect,
}: {
  items: Transaction[];
  onSelect: (item: Transaction) => void;
}) {
  const groups: Array<[string, Transaction[]]> = [];
  items.forEach(item => {
    const day = dayLabel(item.date, item.at);
    const at = groups.findIndex(([label]) => label === day);
    if (at === -1) {
      groups.push([day, [item]]);
    } else {
      groups[at][1].push(item);
    }
  });
  return (
    <View style={styles.activityCard}>
      {groups.map(([day, rows]) => (
        <View key={day} style={styles.activityGroup}>
          <Text style={styles.activityDay}>{day.toUpperCase()}</Text>
          {rows.map((row, index) => (
            <TransactionRow
              key={row.id}
              transaction={row}
              divided={index > 0}
              onPress={() => onSelect(row)}
            />
          ))}
        </View>
      ))}
    </View>
  );
}

function TransactionRow({
  transaction,
  onPress,
  divided = false,
}: {
  transaction: Transaction;
  onPress: () => void;
  divided?: boolean;
}) {
  const inflow = transaction.kind === 'received' || transaction.kind === 'deposit';
  const icon =
    transaction.kind === 'bill'
      ? 'receipt'
      : transaction.kind === 'withdrawal'
        ? 'withdraw'
        : transaction.kind === 'sent'
          ? 'send'
          : 'deposit';
  const tone = inflow
    ? { wrap: styles.txIconIn, color: colors.green, bg: colors.greenSoft }
    : transaction.kind === 'bill'
      ? { wrap: styles.txIconBill, color: colors.clay, bg: colors.claySoft }
      : transaction.kind === 'withdrawal'
        ? { wrap: styles.txIconWait, color: colors.amber, bg: colors.amberSoft }
        : { wrap: styles.txIconOut, color: colors.blue, bg: colors.blueSoft };
  const clock = transaction.date.includes(',')
    ? transaction.date.split(',')[1].trim()
    : transaction.date;
  const settled = /completed/i.test(transaction.status);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={transaction.title}
      onPress={onPress}
      style={({ pressed }) => [
        styles.txRow,
        divided && styles.txRowDivided,
        pressed && styles.pressed,
      ]}>
      <View style={[styles.txIcon, tone.wrap]}>
        <Icon name={icon} size={19} tone={tone.color} />
      </View>
      <View style={styles.txBody}>
        <Text style={styles.txTitle} numberOfLines={1}>
          {transaction.title}
        </Text>
        <View style={styles.txMetaRow}>
          <Text style={styles.txDetail} numberOfLines={1}>
            {transaction.detail}
          </Text>
          {!settled && (
            <View style={styles.txPending}>
              <Text style={styles.txPendingText}>{transaction.status.toUpperCase()}</Text>
            </View>
          )}
        </View>
      </View>
      <View style={styles.txRight}>
        <Text style={[styles.txAmount, inflow && styles.txAmountIn]}>
          {inflow ? '+' : '−'}TZS {transaction.amount.toLocaleString('en-US')}
        </Text>
        <Text style={styles.txClock}>{clock}</Text>
      </View>
    </Pressable>
  );
}

function StatusBadge({ status }: { status: string }) {
  const isPending = /processing|awaiting|requested/i.test(status);
  const isFailure = /failed|rejected/i.test(status);
  const badgeStyle = isFailure
    ? styles.badgeRed
    : isPending
      ? styles.badgeAmber
      : styles.badgeGreen;
  const textStyle = isFailure
    ? styles.badgeTextRed
    : isPending
      ? styles.badgeTextAmber
      : styles.badgeTextGreen;
  return (
    <View style={[styles.statusBadge, badgeStyle]}>
      <Text style={[styles.statusBadgeText, textStyle]}>{status}</Text>
    </View>
  );
}

function FilterChip({
  label,
  selected,
  onPress,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={[styles.filterChip, selected && styles.filterChipSelected]}>
      <Text style={[styles.filterChipText, selected && styles.filterChipTextSelected]}>
        {label}
      </Text>
    </Pressable>
  );
}

function RoundButton({
  label,
  glyph,
  onPress,
}: {
  label: string;
  glyph: string;
  onPress: () => void;
}) {
  const icon = GLYPH_ICONS[glyph];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={styles.roundButton}>
      {icon ? (
        <Icon name={icon} size={20} tone={colors.navy} />
      ) : (
        <Text style={styles.roundButtonGlyph}>{glyph}</Text>
      )}
    </Pressable>
  );
}

function Toggle({
  enabled,
  onPress,
  label,
}: {
  enabled: boolean;
  onPress: () => void;
  label: string;
}) {
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: enabled }}
      onPress={onPress}
      style={[styles.toggle, enabled && styles.toggleOn]}>
      <View style={[styles.toggleKnob, enabled && styles.toggleKnobOn]} />
    </Pressable>
  );
}

function SettingToggle({ title, detail }: { title: string; detail: string }) {
  const [enabled, setEnabled] = useState(true);
  return (
    <View style={styles.settingRow}>
      <View style={styles.settingCopy}>
        <Text style={styles.rowTitle}>{title}</Text>
        <Text style={styles.rowDetail}>{detail}</Text>
      </View>
      <Toggle
        enabled={enabled}
        onPress={() => setEnabled(value => !value)}
        label={title}
      />
    </View>
  );
}

/**
 * One notification.
 *
 * Unread rows are tappable and say so twice — the dot and the accessibility label — because a state
 * carried by colour alone is invisible to a screen reader and easy to miss in sunlight. Once read,
 * the row stops being a button rather than becoming one that does nothing.
 */
function NotificationRow({
  title,
  detail,
  time,
  glyph,
  unread = false,
  onPress,
}: {
  title: string;
  detail: string;
  time: string;
  glyph: string;
  unread?: boolean;
  onPress?: () => void;
}) {
  const body = (
    <>
      <View style={styles.notificationGlyph}>
        <Text style={styles.featureGlyph}>{glyph}</Text>
      </View>
      <View style={styles.featureCopy}>
        <Text style={styles.rowTitle}>{title}</Text>
        <Text style={styles.rowDetail}>{detail}</Text>
        <Text style={styles.helperText}>{time}</Text>
      </View>
      {unread && <View style={styles.notificationUnreadDot} testID="notification-unread" />}
    </>
  );

  if (onPress === undefined || !unread) {
    return <View style={styles.notificationRow}>{body}</View>;
  }

  return (
    <Pressable
      accessibilityLabel={`${title}, unread`}
      accessibilityRole="button"
      accessibilityHint="Marks this notification as read"
      onPress={onPress}
      style={styles.notificationRow}>
      {body}
    </Pressable>
  );
}

const CHANNELS: Array<{ id: ShareChannel; label: string; hint: string }> = [
  { id: 'QR', label: 'QR code', hint: 'Show on screen, or print and attach to the parcel' },
  { id: 'WHATSAPP', label: 'WhatsApp', hint: 'Opens WhatsApp with the approved message ready' },
  { id: 'SMS', label: 'SMS', hint: 'Opens your messaging app with one segment' },
];

/**
 * What the recipient of a link may do with it.
 *
 * `VIEW_AND_FULFIL` is the seller's side: accept the terms, mark the order dispatched, add a courier
 * reference or decline. It is the default when the buyer sends the agreement, because a read-only
 * link leaves the seller with nothing to press and the agreement with no way forward.
 */
/**
 * Dispute reasons as a customer reads them, mapped onto the reason codes the engine records.
 *
 * The code is what the case carries; the label is what the buyer picks. A free-text field here used
 * to open the case with whatever was typed (or with a raw code), which is neither a usable answer
 * nor a reportable one.
 */
const DISPUTE_REASONS: Array<{ code: string; label: string }> = [
  { code: 'NOT_AS_DESCRIBED', label: 'Not as described' },
  { code: 'NEVER_ARRIVED', label: 'Never arrived' },
  { code: 'DAMAGED', label: 'Damaged' },
  { code: 'WRONG_ITEM', label: 'Wrong item' },
  { code: 'OTHER', label: 'Something else' },
];

/** Human label for a stored reason code, falling back to the code itself so nothing is invented. */
function disputeReasonLabel(code: string): string {
  return DISPUTE_REASONS.find(reason => reason.code === code)?.label ?? code;
}

/**
 * Agreement sharing. Everything here is a *view* capability: the engine refuses to let a share
 * touch a journal, an allocation or the version, and the rendered copy goes through the same
 * payload-safety gate the server would apply. A forwarded screenshot of any of this is never
 * proof of payment, because the artifact carries no state — the link re-reads the record.
 */
/** Everything the share sheet holds. Hoisted to App so navigating to the recipient preview and
 * back does not silently discard a link the user has already created. */
export type ShareSheetState = {
  channel: ShareChannel;
  ttlSeconds: number;
  scope: ShareScope;
  language: 'en' | 'sw';
  issued: IssuedShare | null;
  note: string;
};

export type IssuedShare = {
  grant: ShareGrant;
  text: string;
  uri: string;
  templateId: string;
};

function AgreementShare({
  payment,
  engine,
  sheet,
  onPatch,
  onRefresh,
  onBack,
  onPreview,
}: {
  payment: ProtectedPayment;
  engine: ProtectedPaymentEngine;
  sheet: ShareSheetState;
  onPatch: (patch: Partial<ShareSheetState>) => void;
  /** Re-read the aggregate after a command the sheet issues itself, so the list cannot go stale. */
  onRefresh: () => void;
  onBack: () => void;
  onPreview: (token: string) => void;
}) {
  /** Creating and revoking a link are the sheet's own actions, so it keeps its own spinner state. */
  const working = useWorkingAction();
  const workingOn = (key: string, work: () => void) => ({
    busy: working.busy === key,
    onPress: () => {
      working.run(key, work);
    },
  });
  const revoking = working.busy === 'revoke';
  const { channel, ttlSeconds, scope, language, issued } = sheet;
  const note = sheet.note;
  const setNote = (value: string) => onPatch({ note: value });

  const activeChannel = CHANNELS.find(item => item.id === channel)!;
  const live = engine.get(payment.escrowId) ?? payment;
  // Read the grant back from the record rather than trusting the copy we issued, so a revoked link
  // cannot keep claiming to be live.
  const issuedGrant =
    issued === null ? undefined : live.shareGrants.find(item => item.grantId === issued.grant.grantId);
  const issuedRevoked = issuedGrant?.revokedAt !== undefined;

  const qr = useMemo(() => {
    if (issued === null) {
      return null;
    }
    return encodeQrPng(issued.uri, { scale: 6, quietZone: 4 });
  }, [issued]);

  const issue = () => {
    const result = engine.shareAgreement({
      envelope: envelope(live, buyerActor, `share via ${channel}`),
      channel,
      scope,
      language,
      ttlSeconds,
      deviceOrSessionEvidence: 'device:airlipa-app',
    });
    if (!result.ok || result.grant === undefined || result.message === undefined) {
      setNote(result.rejection?.message ?? 'This share was blocked.');
      return;
    }
    onPatch({
      note: '',
      issued: {
        grant: result.grant,
        text: result.message,
        uri: result.uri ?? shortLinkFor(result.grant),
        templateId: result.templateId ?? '',
      },
    });
  };

  const openChannel = async () => {
    if (issued === null) {
      return;
    }
    // No recipient is baked in: the contact is chosen inside WhatsApp or the messaging app, so no
    // phone number is ever held by this sheet or written to the agreement.
    const launch = buildLaunchUri(channel, issued.text);
    try {
      await Linking.openURL(launch.uri);
    } catch {
      // WhatsApp is not installed, or the platform rejected the custom scheme. Fall back to the
      // universal link once, then stop quietly: the message text is already visible on screen, so
      // a user on a device without the app can still copy and send it.
      const fallback = launch.fallbackUri;
      if (fallback !== launch.uri) {
        try {
          await Linking.openURL(fallback);
          setNote('App link unavailable — opened in the browser instead.');
          return;
        } catch {
          setNote('Could not open that app. The message and link above can be sent manually.');
          return;
        }
      }
      setNote('Could not open that app. The message and link above can be sent manually.');
    }
  };

  const systemShare = async () => {
    if (issued === null) {
      return;
    }
    try {
      await Share.share({ message: `${issued.text}\n${issued.uri}` });
    } catch {
      setNote('Sharing was cancelled.');
    }
  };

  return (
    <Page title="SHARE CONTRACT" onBack={onBack}>
      <Text style={styles.pageTitle}>Send it to {live.seller.displayName}</Text>
      <Text style={styles.mutedText}>
        {live.seller.displayName} accepts from this link and updates the delivery from it. The money
        is only paid after they accept.
      </Text>

      <View style={styles.ppSegRow}>
        {CHANNELS.map(item => (
          <Pressable
            key={item.id}
            accessibilityRole="button"
            accessibilityLabel={`Share by ${item.label}`}
            onPress={() => {
              onPatch({ channel: item.id, issued: null, note: '' });
            }}
            style={[styles.ppSeg, channel === item.id && styles.ppSegActive]}>
            <Text style={[styles.ppSegText, channel === item.id && styles.ppSegTextActive]}>
              {item.label.toUpperCase()}
            </Text>
          </Pressable>
        ))}
      </View>
      <Text style={styles.ppHint}>{activeChannel.hint}</Text>

      <PrimaryButton
        title={issued === null ? 'Create link' : 'Create another link'}
        {...workingOn('issue', issue)}
      />

      {note !== '' && (
        <Text accessibilityRole="alert" style={styles.errorMessage}>
          {note}
        </Text>
      )}

      {issued !== null && qr !== null && (
        <>
          {channel === 'QR' ? (
            <View style={styles.ppQrCard}>
              <Image
                accessibilityLabel={`QR code for ${issued.uri}`}
                source={{ uri: qr.dataUri }}
                style={styles.ppQrImage}
                resizeMode="contain"
              />
              <Text style={styles.ppQrCaption}>{issued.text}</Text>
            </View>
          ) : (
            <View style={styles.ppBubble}>
              <Text style={styles.ppBubbleText}>{issued.text}</Text>
              <Text style={styles.ppBubbleLink}>{issued.uri}</Text>
            </View>
          )}

          <View style={styles.ppActionRow}>
            {channel !== 'QR' && (
              <PpAction
                label={channel === 'WHATSAPP' ? 'Open WhatsApp' : 'Open SMS'}
                {...workingOn('open-channel', openChannel)}
              />
            )}
            <PpAction label="More apps" tone="ghost" {...workingOn('system-share', systemShare)} />
            <PpAction
              label="Preview what they see"
              tone="ghost"
              onPress={() => onPreview(issued.grant.token)}
            />
          </View>

          <View style={styles.ppGrantRow}>
            <View style={styles.ppGrantBody}>
              <Text style={styles.ppGrantTitle}>
                {issuedRevoked ? 'Link revoked' : 'Link is live'}
              </Text>
              <Text style={styles.ppGrantMeta}>
                {issuedRevoked
                  ? 'Nobody can open it now'
                  : `Expires ${new Date(issued.grant.expiresAt).toLocaleString('en-GB')}`}
              </Text>
            </View>
            {!issuedRevoked && (
              <Pressable
              accessibilityRole="button"
              accessibilityLabel="Revoke this link"
              accessibilityState={{ busy: revoking, disabled: revoking }}
              disabled={revoking}
              onPress={() =>
                working.run('revoke', () => {
                  const outcome = engine.revokeShareGrant({
                    envelope: envelope(engine.get(payment.escrowId)!, buyerActor, 'revoke share'),
                    grantId: issued.grant.grantId,
                    deviceOrSessionEvidence: 'device:airlipa-app',
                  });
                  if (!outcome.ok) {
                    setNote(outcome.rejection?.message ?? 'Could not revoke.');
                    return;
                  }
                  setNote('Link revoked.');
                  onRefresh();
                })
              }
              style={styles.ppRevoke}>
              {revoking ? (
                <ActivityIndicator size="small" color={colors.clay} />
              ) : (
                <Text style={styles.ppRevokeText}>REVOKE</Text>
              )}
            </Pressable>
            )}
          </View>
        </>
      )}
    </Page>
  );
}

function PpListCard({
  payment,
  onPress,
}: {
  payment: ProtectedPayment;
  onPress: () => void;
}) {
  const frozen = payment.allocations.disputeFrozen;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open ${payment.humanReference}`}
      onPress={onPress}
      style={styles.ppListCard}>
      <View style={styles.ppListTop}>
        <Text style={styles.ppListRef}>{payment.humanReference}</Text>
        <Text style={styles.ppListState}>{ESCROW_BADGE[payment.state]}</Text>
      </View>
      <Text style={styles.ppListTitle}>{payment.terms.orderSnapshot.items[0]?.label ?? 'Order'}</Text>
      <Text style={styles.ppListAmount}>
        TZS {payment.terms.requiredAmount.toLocaleString('en-US')} ·{' '}
        {ESCROW_BADGE[payment.state].toLowerCase()}
      </Text>
      {frozen > 0 && (
        <Text style={styles.ppListFrozen}>
          TZS {frozen.toLocaleString('en-US')} frozen in dispute
        </Text>
      )}
    </Pressable>
  );
}

function PpAction({
  label,
  onPress,
  tone = 'primary',
  busy = false,
}: {
  label: string;
  onPress: () => void;
  tone?: 'primary' | 'ghost' | 'danger';
  busy?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ busy, disabled: busy }}
      disabled={busy}
      testID={busy ? 'working-button' : undefined}
      onPress={onPress}
      style={({ pressed }) => [
        styles.ppAction,
        tone === 'primary' && styles.ppActionPrimary,
        tone === 'ghost' && styles.ppActionGhost,
        tone === 'danger' && styles.ppActionDanger,
        busy && styles.buttonBusy,
        pressed && !busy && styles.pressed,
      ]}>
      <View style={styles.buttonLabelRow}>
        {busy && (
          <ActivityIndicator
            size="small"
            color={
              tone === 'primary' ? colors.surface : tone === 'danger' ? colors.clay : colors.navy
            }
          />
        )}
        <Text
          style={[
            styles.ppActionText,
            tone === 'primary' && styles.ppActionTextPrimary,
            tone === 'danger' && styles.ppActionTextDanger,
          ]}>
          {label}
        </Text>
      </View>
    </Pressable>
  );
}

/**
 * Finish a committed outcome: queue the legs, take the provider results, match the custody
 * statement and settle.
 *
 * The buyer's release (and the seller's decline) only commits where the money should go. In a
 * deployment the rest is a backend job rather than four buttons on a customer's phone, so it runs
 * immediately after the command that committed the outcome. Every step is the same engine command
 * with the same role it always had, and the first rejection stops the chain and is shown — a payout
 * that could not complete must never look like one that did.
 */
function completePayout(
  engine: ProtectedPaymentEngine,
  protectedPaymentId: string,
  report: (label: string, outcome: { ok: boolean; rejection?: { message?: string } }) => boolean,
) {
  const id = protectedPaymentId;
  let current = engine.get(id)!;
  if (current.state === 'OUTCOME_COMMITTED') {
    if (
      !report(
        'payout instruction',
        engine.queueTransferInstructions(envelope(current, schedulerActor, 'drain payout outbox')),
      )
    ) {
      return;
    }
    engine.dispatchQueuedInstructions(id);
  }
  for (let attempt = 0; attempt < 8; attempt += 1) {
    current = engine.get(id)!;
    const open = current.payables.find(payable => payable.state !== 'FINAL_SUCCESS');
    if (open === undefined) {
      break;
    }
    const instruction = current.instructions.find(
      item => item.instructionId === open.instructionId,
    );
    if (instruction === undefined) {
      break;
    }
    if (
      !report(
        'provider confirmation',
        engine.applyProviderResult({
          ...envelope(current, webhookActor, 'provider webhook'),
          instructionId: instruction.instructionId,
          authenticated: true,
          rawStatus: 'SUCCESS',
        }),
      )
    ) {
      return;
    }
  }
  current = engine.get(id)!;
  if (current.state !== 'EXECUTION_PENDING') {
    return;
  }
  if (
    !report(
      'reconciliation',
      engine.recordReconciliationMatch({
        ...envelope(current, financeOpsActor, 'custody statement'),
        statementRef: `STMT-${new Date().toISOString().slice(0, 10)}`,
      }),
    )
  ) {
    return;
  }
  current = engine.get(id)!;
  report('settlement', engine.settle(envelope(current, schedulerActor, 'all legs final')));
}

/**
 * The state as a buyer would say it, rather than as the engine names it.
 *
 * 'OUTCOME_COMMITTED' and 'EXECUTION_PENDING' both read as "releasing" because the difference
 * between them is our transfer machinery, not something the buyer does or needs to understand.
 */
const ESCROW_BADGE: Record<AggregateState, string> = {
  DRAFT: 'WAITING FOR THE SELLER',
  PAYMENT_PENDING: 'READY TO PAY',
  FUNDED_PROTECTED: 'MONEY IN ESCROW',
  FULFILMENT_IN_PROGRESS: 'ON ITS WAY',
  AWAITING_ACCEPTANCE: 'YOUR DECISION',
  DISPUTE_FROZEN: 'DISPUTE OPEN',
  OUTCOME_COMMITTED: 'RELEASING',
  EXECUTION_PENDING: 'RELEASING',
  EXECUTION_EXCEPTION: 'UNDER REVIEW',
  FUNDING_EXCEPTION: 'UNDER REVIEW',
  CANCELLED: 'CANCELLED',
  EXPIRED: 'EXPIRED',
  SETTLED: 'COMPLETED',
};

/** Where the contract stands, in the only six steps a buyer has to follow. */
type EscrowStepStatus = 'done' | 'current' | 'todo';

type EscrowStep = {
  key: string;
  label: string;
  detail: string;
  status: EscrowStepStatus;
};

/** Index of the step a state sits on; 6 means every step is behind us. */
const ESCROW_STEP_CURSOR: Record<AggregateState, number> = {
  DRAFT: 1,
  PAYMENT_PENDING: 2,
  FUNDING_EXCEPTION: 2,
  EXPIRED: 2,
  FUNDED_PROTECTED: 3,
  FULFILMENT_IN_PROGRESS: 4,
  AWAITING_ACCEPTANCE: 5,
  OUTCOME_COMMITTED: 5,
  EXECUTION_PENDING: 5,
  EXECUTION_EXCEPTION: 5,
  DISPUTE_FROZEN: 5,
  CANCELLED: 1,
  SETTLED: 6,
};

/**
 * The timeline, worked out from the aggregate itself.
 *
 * Six plain steps, one of them "yours" at a time. Everything the engine tracks that a buyer cannot
 * act on - funding intents, payout legs, provider results, custody matching - stays out of this: it
 * is our problem, not theirs, and putting it on screen is what made the flow unreadable.
 */
function escrowSteps(payment: ProtectedPayment): EscrowStep[] {
  const cursor =
    payment.state === 'DISPUTE_FROZEN'
      ? ESCROW_STEP_CURSOR[payment.preDisputeState ?? 'AWAITING_ACCEPTANCE']
      : ESCROW_STEP_CURSOR[payment.state];
  const seller = payment.seller.displayName;
  const sellerAccepted = payment.terms.termsAcceptance.some(a => a.party === 'SELLER');
  const refunded = payment.allocations.buyerRefundAllocated;
  const paidOut = payment.allocations.merchantAllocated;

  const drafts: Array<{ key: string; label: string; done: string; now: string }> = [
    {
      key: 'created',
      label: 'Contract created',
      done: new Date(payment.createdAt).toLocaleDateString('en-GB', {
        day: 'numeric',
        month: 'short',
      }),
      now: '',
    },
    {
      key: 'accepted',
      label: sellerAccepted ? `${seller} accepted` : `${seller} accepts the contract`,
      done: 'Accepted from the link you shared',
      now: `Waiting for ${seller} to open the link`,
    },
    {
      key: 'funded',
      label: 'Money in escrow',
      done: `TZS ${payment.funding.confirmedFundingAmount.toLocaleString('en-US')} held for you`,
      now: 'Waiting for your payment',
    },
    {
      key: 'dispatched',
      label: 'Order on its way',
      done: `Dispatched by ${seller}`,
      now: `Waiting for ${seller} to dispatch`,
    },
    {
      key: 'delivered',
      label: 'Delivered',
      done: 'Delivery recorded',
      now: `Waiting for ${seller} to record delivery`,
    },
    {
      key: 'released',
      label: refunded > 0 ? 'Money back to you' : 'Money released to the seller',
      done:
        refunded > 0
          ? `TZS ${refunded.toLocaleString('en-US')} refunded to you`
          : `TZS ${paidOut.toLocaleString('en-US')} sent to ${seller}`,
      now: 'You release it once you have the item',
    },
  ];

  return drafts.map((step, index) => ({
    key: step.key,
    label: step.label,
    detail: index < cursor ? step.done : index === cursor ? step.now : '',
    status: index < cursor ? 'done' : index === cursor ? 'current' : 'todo',
  }));
}

function EscrowTimeline({ payment }: { payment: ProtectedPayment }) {
  const steps = escrowSteps(payment);
  return (
    <View style={styles.ppTimeline}>
      {steps.map((step, index) => (
        <View key={step.key} style={styles.ppTimelineRow} testID={`escrow-step-${step.key}`}>
          <View style={styles.ppTimelineGutter}>
            <View
              style={[
                styles.ppTimelineDot,
                step.status === 'done' && styles.ppTimelineDotDone,
                step.status === 'current' && styles.ppTimelineDotCurrent,
              ]}
            />
            {index < steps.length - 1 && (
              <View
                style={[
                  styles.ppTimelineLine,
                  step.status === 'done' && styles.ppTimelineLineDone,
                ]}
              />
            )}
          </View>
          <View style={styles.ppTimelineCopy}>
            <Text
              style={[
                styles.ppTimelineLabel,
                step.status === 'current' && styles.ppTimelineLabelCurrent,
                step.status === 'todo' && styles.ppTimelineLabelTodo,
              ]}>
              {step.label}
            </Text>
            {step.detail !== '' && <Text style={styles.ppTimelineDetail}>{step.detail}</Text>}
          </View>
        </View>
      ))}
    </View>
  );
}

function PpDetail({
  payment,
  engine,
  message,
  onAction,
  onBack,
  onOpenDispute,
  onOpenShare,
  onPay,
  onShow,
}: {
  payment: ProtectedPayment;
  engine: ProtectedPaymentEngine;
  message: string;
  onAction: (label: string, outcome: { ok: boolean; rejection?: { message?: string } }) => boolean;
  onBack: () => void;
  onOpenDispute: () => void;
  onOpenShare: () => void;
  onPay: () => void;
  onShow: (id: string) => void;
}) {
  /** The hub's own actions — pay, release, withdraw — each get a spinner while they run. */
  const working = useWorkingAction();
  const workingOn = (key: string, work: () => void) => ({
    busy: working.busy === key,
    onPress: () => {
      working.run(key, work);
    },
  });
  const seller = payment.seller.displayName;
  const item = payment.terms.orderSnapshot.items[0]?.label ?? 'Protected contract';
  const amount = payment.terms.requiredAmount;
  const held = payment.allocations.unallocatedProtected;
  const stepUp = { ...buyerActor, stepUpAuthenticated: true };
  const refresh = () => engine.get(payment.escrowId)!;
  const eligible = engine.releaseEligibility(payment.escrowId);
  const fees = payment.state === 'PAYMENT_PENDING' ? engine.feeBreakdown(payment.escrowId) : null;
  const canShare =
    payment.state === 'DRAFT' ||
    payment.state === 'PAYMENT_PENDING' ||
    payment.state === 'FUNDED_PROTECTED' ||
    payment.state === 'FULFILMENT_IN_PROGRESS';

  return (
    <Page title="ESCROW" onBack={onBack}>
      <View style={styles.ppHubCard}>
        <Text style={styles.ppHubState}>{ESCROW_BADGE[payment.state]}</Text>
        <Text style={styles.ppHubTitle}>{item}</Text>
        <Text style={styles.ppHubAmount}>TZS {amount.toLocaleString('en-US')}</Text>
        <Text style={styles.ppHubMeta}>
          With {seller} · {payment.humanReference}
        </Text>
      </View>

      <EscrowTimeline payment={payment} />

      {message !== '' && (
        <Text accessibilityRole="alert" style={styles.errorMessage}>
          {message}
        </Text>
      )}

      {/* Only the buyer's own moves are buttons: pay, and later release. Accepting for the seller,
          dispatching, courier evidence, analyst decisions and payouts all belong to somebody else,
          so they are never offered as taps here. */}
      {fees !== null && (
        <>
          {/* Fees before the money moves, in the three lines the buyer will be charged against. */}
          <View style={styles.ppFeeCard}>
            <View style={styles.ppFeeRow}>
              <Text style={styles.ppFeeLabel}>You pay</Text>
              <Text style={styles.ppFeeValue}>TZS {fees.gross.toLocaleString('en-US')}</Text>
            </View>
            <View style={styles.ppFeeRow}>
              <Text style={styles.ppFeeLabel}>Fee</Text>
              <Text style={styles.ppFeeValue}>
                TZS {(fees.gross - fees.merchant).toLocaleString('en-US')}
              </Text>
            </View>
            <View style={styles.ppFeeDivider} />
            <View style={styles.ppFeeRow}>
              <Text style={styles.ppFeeLabel}>{seller} receives</Text>
              <Text style={styles.ppFeeValueStrong}>
                TZS {fees.merchant.toLocaleString('en-US')}
              </Text>
            </View>
          </View>
          <PrimaryButton
            title={`Pay TZS ${amount.toLocaleString('en-US')}`}
            {...workingOn('pay', onPay)}
          />
        </>
      )}
      {payment.state === 'AWAITING_ACCEPTANCE' && (
        <>
          <PrimaryButton
            title={`Release TZS ${held.toLocaleString('en-US')} to ${seller}`}
            {...workingOn('release', () => {
              // The release is the buyer's last act. Everything after it - the payout legs, the
              // provider's confirmations, the custody match, closing the agreement - is our side of
              // the flow, so it runs here instead of asking the buyer to press buttons that belong
              // to operations.
              if (
                onAction(
                  'release',
                  engine.buyerRelease(envelope(refresh(), stepUp, 'BUYER_CONFIRMED_DELIVERY')),
                )
              ) {
                completePayout(engine, payment.escrowId, onAction);
              }
            })}
          />
          {!eligible.eligible && <Text style={styles.ppBlockedReason}>{eligible.reason}</Text>}
          <SecondaryButton title="Something is wrong — raise a dispute" onPress={onOpenDispute} />
        </>
      )}

      {/* The timeline already says who the ball is with, so the plain-sentence notice is only for
          the states a step cannot describe on its own: a frozen case, a payout in flight, or a
          provider result we are still verifying. */}
      {(payment.state === 'DISPUTE_FROZEN' ||
        payment.state === 'OUTCOME_COMMITTED' ||
        payment.state === 'EXECUTION_PENDING' ||
        payment.state === 'EXECUTION_EXCEPTION' ||
        payment.state === 'FUNDING_EXCEPTION') && <PpWaitingNotice payment={payment} />}

      {payment.dispute && (
        <View style={styles.ppDisputeCard}>
          <Text style={styles.ppDisputeRef}>{payment.dispute.caseReference}</Text>
          <Text style={styles.ppDisputeMeta}>
            {payment.dispute.state === 'DECIDED' ? 'Decided' : 'Under review'} ·{' '}
            {disputeReasonLabel(payment.dispute.reasonCode)}
          </Text>
          <Text style={styles.ppDisputeAmount}>
            TZS {payment.dispute.disputedAmount.toLocaleString('en-US')} frozen
          </Text>
          {payment.dispute.description !== '' && (
            <Text style={styles.ppDisputeDetail}>{payment.dispute.description}</Text>
          )}
          {payment.dispute.decision && (
            <Text style={styles.ppDisputeDecision}>
              Seller TZS {payment.dispute.decision.sellerAmount.toLocaleString('en-US')} · you TZS{' '}
              {payment.dispute.decision.buyerAmount.toLocaleString('en-US')}
            </Text>
          )}
          {payment.state === 'DISPUTE_FROZEN' && payment.dimensions.dispute !== 'DECIDED' && (
            <SecondaryButton
              title="Withdraw the dispute"
              {...workingOn('withdraw', () =>
                onAction(
                  'withdraw dispute',
                  engine.withdrawDispute(envelope(refresh(), buyerActor, 'resolved with seller')),
                ),
              )}
            />
          )}
        </View>
      )}

      {payment.state === 'SETTLED' && (
        <InfoBanner
          title="Complete"
          message="The money has been paid out and this contract is closed."
        />
      )}
      {(payment.state === 'CANCELLED' || payment.state === 'EXPIRED') && (
        <InfoBanner
          title={payment.state === 'CANCELLED' ? 'Cancelled' : 'Expired'}
          message="No money moved. You can start a new contract at any time."
        />
      )}

      {canShare && <SecondaryButton title="Send the contract link" onPress={onOpenShare} />}
      <LinkButton
        title="All contracts"
        onPress={() => {
          onShow(payment.escrowId);
          onBack();
        }}
      />
    </Page>
  );
}

function PpWaitingNotice({ payment }: { payment: ProtectedPayment }) {
  const seller = payment.seller.displayName;
  let title = '';
  let message = '';
  switch (payment.state) {
    case 'DRAFT':
      title = `Waiting for ${seller} to accept`;
      message =
        'The seller opens the link you sent, reads the same version and accepts it. This page updates as soon as they do.';
      break;
    case 'PAYMENT_PENDING':
      title = 'Waiting for your payment';
      message =
        'Nothing is protected until the licensed partner confirms the money reached the safeguarded account.';
      break;
    case 'FUNDED_PROTECTED':
      title = `Waiting for ${seller} to dispatch`;
      message =
        'Your money is protected and the seller is preparing the order. You will be asked to confirm delivery once it has been verified.';
      break;
    case 'FULFILMENT_IN_PROGRESS':
      title = 'Your order is on the way';
      message =
        'The seller has dispatched it. We will ask you to confirm delivery as soon as the courier records it.';
      break;
    case 'DISPUTE_FROZEN':
      title = 'Your case is with us';
      message = payment.dimensions.dispute === 'DECIDED'
        ? 'The case has been decided. The outcome is being paid out.'
        : 'An independent analyst is reviewing the evidence. The money stays frozen and nothing moves until the case is decided.';
      break;
    case 'OUTCOME_COMMITTED':
      title = 'Releasing the money';
      message = `The release is recorded. We are instructing the licensed partner to pay ${seller}.`;
      break;
    case 'EXECUTION_PENDING':
      title = 'Payment on its way';
      message =
        'The licensed partner is moving the money. It is not final until they confirm it.';
      break;
    case 'EXECUTION_EXCEPTION':
      title = 'We are checking this payment';
      message =
        'The partner’s confirmation did not arrive as expected. We are verifying it with them, and no duplicate transfer will be sent.';
      break;
    case 'FUNDING_EXCEPTION':
      title = 'A late payment arrived';
      message =
        'Money reached the safeguarded account after the funding window closed. It is being returned to the account it came from.';
      break;
    default:
      return null;
  }
  return <InfoBanner title={title} message={message} />;
}


function EmptyState({ title, message }: { title: string; message: string }) {
  return (
    <View style={styles.emptyState}>
      <SuccessMark />
      <Text style={styles.sectionTitle}>{title}</Text>
      <Text style={styles.mutedText}>{message}</Text>
    </View>
  );
}

function SuccessMark() {
  // This used to be the literal character "✓" in a green circle, which renders differently on every
  // device font. The ring is drawn as two stacked circles so the mark reads as a seal rather than a
  // tick pasted on a chip.
  return (
    <View style={styles.successMark}>
      <View style={styles.successMarkRing}>
        <Icon name="check" size={26} tone={colors.surface} />
      </View>
    </View>
  );
}

/**
 * When the entry actually happened. `transaction.date` is what the activity list shows ("Just now"),
 * which is useless on a receipt; `at` is the recorded instant. Formatted by hand rather than through
 * Intl, because Hermes' Intl support varies by build.
 */
function receiptWhen(transaction: Transaction): string {
  const at = transaction.at ? new Date(transaction.at) : null;
  if (!at || Number.isNaN(at.getTime())) {
    return transaction.date;
  }
  const months = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
  ];
  const clock = `${String(at.getHours()).padStart(2, '0')}:${String(
    at.getMinutes(),
  ).padStart(2, '0')}`;
  return `${at.getDate()} ${months[at.getMonth()]} ${at.getFullYear()} at ${clock}`;
}

/**
 * The parties are labelled per kind, because one table cannot describe all of them: a top-up has a
 * source, a transfer has a destination, a bill has an account reference. Only what the ledger record
 * actually holds is shown - no fee line, because Transaction does not carry one, and inventing
 * "TZS 0" here would be a number on a receipt that nothing produced.
 */
function receiptRows(transaction: Transaction): Array<[string, string]> {
  if (transaction.kind === 'deposit') {
    return [
      ['Added to', 'AirLipa wallet'],
      ['Top-up from', transaction.detail],
    ];
  }
  if (transaction.kind === 'bill') {
    return [
      ['Biller', transaction.title],
      ['Account reference', transaction.detail],
    ];
  }
  if (transaction.kind === 'withdrawal') {
    return [
      ['Withdrawal to', transaction.detail],
      ['From', 'AirLipa wallet'],
    ];
  }
  if (transaction.kind === 'received') {
    return [['Received from', transaction.detail]];
  }
  return [
    ['Sent to', transaction.title],
    ['Destination', transaction.detail],
  ];
}

/**
   * The same fields the screen renders, assembled for paper. Both paths read receiptRows and
   * receiptWhen, so a PDF cannot disagree with the phone about who was paid or when it happened.
   */
/**
 * The paper copy of the receipt. A downloaded PDF is the artefact people forward, so it carries the
 * same redacted rows as the share text and the same not-proof-of-payment line, rather than the raw
 * ledger. Only the phone sees the unredacted record.
 */
/** The kicker is what the entry is, taken from the ledger's own kind - not from the heading. */
function receiptKindLabel(transaction: Transaction): string {
  switch (transaction.kind) {
    case 'deposit':
      return 'WALLET TOP-UP';
    case 'bill':
      return 'BILL PAYMENT';
    case 'withdrawal':
      return 'WITHDRAWAL';
    case 'received':
      return 'MONEY RECEIVED';
    default:
      return 'TRANSFER';
  }
}

function receiptPdfData(transaction: Transaction, title: string): ReceiptPdfData {
  return {
    title,
    kindLabel: receiptKindLabel(transaction),
    // Split so the document can set "TZS" at 11pt and the figure at 27pt, the way an invoice does.
    currency: 'TZS',
    amount: transaction.amount.toLocaleString('en-US'),
    caption: redactForOutbound(transaction.title),
    statusTone:
      transaction.status === 'Completed'
        ? 'success'
        : transaction.status === 'Pending'
          ? 'warning'
          : 'danger',
    status: transaction.status,
    rows: receiptRows(transaction).map(
      ([label, value]) => [label, redactForOutbound(value)] as [string, string],
    ),
    reference: redactForOutbound(transaction.id),
    when: receiptWhen(transaction),
    footer: DISCLAIMERS.en,
  };
}

/**
 * Plain text for the share sheet, and the same fields go into the PDF.
 *
 * A receipt is the one screen in the app that shows everything the ledger holds, so its outbound
 * copy is the place where the payload rules actually bite. PD-02 bans institution names in text that
 * travels over chat, and a transfer's destination is exactly such a name; PD-03 bans phone numbers,
 * and a recipient typed as an MSISDN is one. So the rows are redacted here while the screen keeps the
 * full record, and NOTIF-04's approved not-proof-of-payment line is appended - a receipt forwarded to
 * a third party must not read as evidence that funds moved.
 *
 * The on-screen rows stay verbatim: inside the app the user is entitled to see their own bank.
 */
function receiptOutboundLines(transaction: Transaction, title: string): string[] {
  return [
    `AirLipa - ${title}`,
    `TZS ${transaction.amount.toLocaleString('en-US')}`,
    `Status: ${transaction.status}`,
    ...receiptRows(transaction).map(
      ([label, value]) => `${label}: ${redactForOutbound(value)}`,
    ),
    `Reference: ${redactForOutbound(transaction.id)}`,
    `When: ${receiptWhen(transaction)}`,
    DISCLAIMERS.en,
  ];
}

/** Plain text for the share sheet. No markup: it lands in WhatsApp, SMS and email unchanged. */
function receiptShareText(transaction: Transaction, title: string): string {
  const text = receiptOutboundLines(transaction, title).join('\n');
  // Fail closed. If a future ledger field starts carrying something the gate rejects, this throws in
  // development instead of quietly sending it, and the receipt tests catch it before a user does.
  assertSharePayloadSafe({ text, uri: '', language: 'en' });
  return text;
}

function ReceiptRow({
  label,
  value,
  strong,
  testID,
}: {
  label: string;
  value: string;
  strong?: boolean;
  testID?: string;
}) {
  return (
    <View style={styles.receiptRow} testID={testID}>
      <Text style={styles.receiptRowLabel}>{label}</Text>
      <Text style={[styles.receiptRowValue, strong && styles.receiptRowValueStrong]}>{value}</Text>
    </View>
  );
}

/**
 * A payment receipt, drawn as a slip: the seal and the amount up top, the itemised record in a
 * card, then a perforated tear before the reference block - the part you keep. The tear is three
 * views (notch, dashed rule, notch) rather than a border, because RN clips a child that overhangs a
 * card with rounded corners.
 */
function transactionReceiptPage(
  page: (
    title: string,
    children: ReactNode,
    options?: { subtitle?: string; onBack?: () => void; trailing?: ReactNode },
  ) => ReactNode,
  transaction: Transaction,
  title: string,
  onHome: () => void,
  onActivity: () => void,
  actions: {
    download: (transaction: Transaction, title: string) => void;
    share: (transaction: Transaction, title: string) => void;
    notice: string;
    saving: boolean;
    sharing: boolean;
    /** The receipt page is not a component, so it cannot call the setter directly. */
    notify: (message: string) => void;
  },
) {
  const statusTone =
    transaction.status === 'Completed'
      ? styles.receiptStatusDone
      : transaction.status === 'Pending'
        ? styles.receiptStatusPending
        : styles.receiptStatusFailed;

  return page(
    'PAYMENT RECEIPT',
    <>
      <View style={styles.receiptHero}>
        <SuccessMark />
        <Text style={styles.receiptTitle}>{title}</Text>
        <Text style={styles.receiptHeroAmount}>TZS {transaction.amount.toLocaleString('en-US')}</Text>
        <Text style={styles.receiptCaption}>{transaction.title}</Text>
      </View>

      <View style={styles.receiptCard} testID="receipt-card">
        <View style={styles.receiptCardTop}>
          <View style={styles.receiptStatusRow}>
            <Text style={styles.receiptRowLabel}>Status</Text>
            <View style={[styles.receiptStatusPill, statusTone]}>
              <Text style={styles.receiptStatusText}>{transaction.status}</Text>
            </View>
          </View>
          {receiptRows(transaction).map(([label, value]) => (
            <ReceiptRow key={label} label={label} value={value} />
          ))}
          <ReceiptRow label="Amount" value={`TZS ${transaction.amount.toLocaleString('en-US')}`} strong />
        </View>

        <View style={styles.receiptTear} testID="receipt-tear">
          <View style={styles.receiptNotch} />
          <View style={styles.receiptTearLine} />
          <View style={styles.receiptNotch} />
        </View>

        <View style={styles.receiptCardBottom}>
          <ReceiptRow label="Reference" value={transaction.id} testID="receipt-reference" />
          <ReceiptRow label="When" value={receiptWhen(transaction)} testID="receipt-when" />
        </View>
      </View>

      <View style={styles.receiptActions}>
        <Pressable
          accessibilityLabel="Share receipt"
          accessibilityRole="button"
          accessibilityState={{ busy: actions.sharing, disabled: actions.sharing }}
          disabled={actions.sharing}
          onPress={() => actions.share(transaction, title)}
          style={({ pressed }) => [
            styles.receiptAction,
            actions.sharing && styles.receiptActionBusy,
            pressed && !actions.sharing && styles.pressed,
          ]}
          testID="receipt-share">
          {actions.sharing ? (
            <ActivityIndicator size="small" color={colors.navy} />
          ) : (
            <Icon name="share" size={17} tone={colors.navy} />
          )}
          <Text style={styles.receiptActionText}>
            {actions.sharing ? 'Preparing…' : 'Share'}
          </Text>
        </Pressable>
        <Pressable
          accessibilityLabel="Download receipt as PDF"
          accessibilityRole="button"
          disabled={actions.saving}
          onPress={() => actions.download(transaction, title)}
          style={({ pressed }) => [
            styles.receiptAction,
            actions.saving && styles.receiptActionBusy,
            pressed && styles.pressed,
          ]}
          testID="receipt-download">
          <Icon name="download" size={17} tone={colors.navy} />
          <Text style={styles.receiptActionText}>
            {actions.saving ? 'Preparing PDF…' : 'Download PDF'}
          </Text>
        </Pressable>
      </View>
      {actions.notice !== '' ? (
        <Text accessibilityRole="alert" style={styles.receiptNotice} testID="receipt-notice">
          {actions.notice}
        </Text>
      ) : null}

      <PrimaryButton title="Back to home" onPress={onHome} />
      <LinkButton title="View transactions" onPress={onActivity} />
    </>,
    { subtitle: 'PAYMENT COMPLETE', onBack: onHome },
  );
}

/**
 * The screens that do not carry the dock.
 *
 * The dock is the app's spine as of 2026-12-28, so it is drawn on every screen the user has signed
 * in to. The eight screens below are the onboarding run before that: there is no wallet yet, no
 * beneficiary to send to, and each one already ends in its own single primary action. A "Add money"
 * chip under a "Create account" form is a navigation bar with nothing behind it.
 *
 * Keep this list exhaustive rather than deriving it: a new screen is docked by default, and the
 * test suite walks the Screen union to prove the only exceptions are the pre-auth ones.
 */
export const DOCKLESS_SCREENS: readonly Screen[] = [
  'splash',
  'welcome',
  'register',
  'verify',
  'identity',
  'identity-review',
  'login',
  'recover',
  'code-sent',
];

/**
 * Which dock action owns a screen, so the bar can mark where the user is standing.
 *
 * Every step of a flow maps to the action that started it: the four deposit screens are "Add money",
 * the five transfer screens are "Send", and the whole protected-payment run is "Escrow". Screens
 * reached from somewhere else - history, profile, bill payments - own no action and light nothing
 * up, because a bar that highlights the wrong chip is worse than a bar that highlights none.
 */
const DOCK_SECTION: Partial<Record<Screen, Screen>> = {
  'deposit-amount': 'deposit-amount',
  'deposit-review': 'deposit-amount',
  'deposit-confirm': 'deposit-amount',
  'deposit-receipt': 'deposit-amount',
  'send-recipient': 'send-recipient',
  'send-amount': 'send-recipient',
  'send-review': 'send-recipient',
  'send-confirm': 'send-recipient',
  'send-receipt': 'send-recipient',
  escrow: 'escrow',
  'escrow-create': 'escrow',
  'escrow-active': 'escrow',
  'escrow-dispute': 'escrow',
  'escrow-share': 'escrow',
  'escrow-verify': 'escrow',
  more: 'more',
};

/**
 * The four money actions, pinned to the bottom of every signed-in screen.
 *
 * They used to be a row of tiles under the spending chart, which meant the most common things a
 * user does were positioned by where the chart happened to end. They then became a dock that only
 * Home had, which made the one permanent piece of navigation disappear exactly when the user had
 * gone somewhere and needed it - so a mid-flow screen left "Go back" as the only way out. As of
 * 2026-12-28 the dock is drawn on all of them, and crossing to it in the middle of a form costs
 * nothing: every flow keeps its state in AppContent, so the typed recipient, amount and provider are
 * still there when the user comes back through the bar.
 *
 * Order is the order of use. The money-holding action reads "Escrow" here: the product decision of
 * 2026-12-25 lifted FR-M06-09's ban on that word for IN-APP navigation only. The ban still governs
 * anything that LEAVES the app - validateSharePayload in src/protectedPayment/share.ts rejects a
 * QR/WhatsApp/SMS payload containing "escrow" outright - so shared contract text and the legal copy
 * keep saying "protected payment". Do not unify the wording across that boundary without changing
 * the validator deliberately.
 */
function QuickDock({
  current,
  onNavigate,
  bottomInset,
}: {
  current: Screen;
  onNavigate: (target: Screen) => void;
  bottomInset: number;
}) {
  const actions: Array<[string, string, Screen, string, string]> = [
    ['deposit', 'Add money', 'deposit-amount', colors.green, colors.greenSoft],
    ['shield', 'Escrow', 'escrow', colors.clay, colors.claySoft],
    ['send', 'Send', 'send-recipient', colors.blue, colors.blueSoft],
    ['grid', 'All services', 'more', colors.navy, colors.inkHairline],
  ];
  // The flow the current screen belongs to, or null on a screen no action owns.
  const active = DOCK_SECTION[current] ?? null;
  return (
    <View
      testID="quick-dock"
      style={[styles.dock, { paddingBottom: Math.max(bottomInset, 10) }]}>
      {actions.map(([icon, label, target, tint, soft]) => {
        const isActive = active === target;
        return (
          <Pressable
            key={label}
            testID={`dock-action-${target}`}
            accessibilityRole="button"
            accessibilityLabel={label}
            // Screen readers announce "selected" on the step of the flow the user is already in, so
            // the highlight is not a colour-only cue.
            accessibilityState={{ selected: isActive }}
            onPress={() => onNavigate(target)}
            style={({ pressed }) => [styles.dockAction, pressed && styles.pressed]}>
            {/* Selected is the solid operator tint with a surface-coloured glyph; unselected is the
                same tint at 10%. The chip keeps its 34dp box either way - a border or a scale would
                make the current chip a different size from its neighbours - so the fill is the whole
                of the state, and the four actions still keep their own colours. */}
            <View style={[styles.dockChip, { backgroundColor: isActive ? tint : soft }]}>
              <Icon name={icon} size={19} tone={isActive ? colors.surface : tint} />
            </View>
            <Text style={styles.dockLabel} numberOfLines={2}>
              {label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/**
 * The profile entry, top-right of the Home header.
 *
 * The tab bar used to carry Home, Payment, Message and Account. It is gone: the money actions live
 * in the pinned dock, Notifications sits in the greeting row, and everything else is on All
 * services. Account is the one destination that needs a permanent place, so it takes the header slot
 * other screens use for the brand mark - shown as the user's initials rather than a generic person
 * glyph, because it opens their own record.
 */
function AccountButton({
  initials,
  onPress,
}: {
  initials: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Account"
      hitSlop={8}
      onPress={onPress}
      style={({ pressed }) => [styles.accountButton, pressed && styles.pressed]}>
      <Text style={styles.accountInitials}>{initials}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  app: {
    flex: 1,
    backgroundColor: colors.background,
  },
  page: {
    flex: 1,
  },
  header: {
    minHeight: 54,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    gap: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  headerCopy: {
    flex: 1,
  },
  headerTitle: {
    color: colors.blue,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.3,
  },
  headerSubtitle: {
    color: colors.muted,
    fontSize: 9,
    marginTop: 3,
  },
  brandMark: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.blueSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandDot: {
    color: colors.blue,
    fontSize: 15,
  },
  backButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backArrow: {
    color: colors.navy,
    fontSize: 31,
    lineHeight: 34,
    marginTop: -4,
  },
  pageContent: {
    paddingHorizontal: 16,
    paddingTop: 20,
    paddingBottom: 28,
  },
  pageTitle: {
    color: colors.navy,
    fontSize: 22,
    fontWeight: '700',
    marginBottom: 6,
  },
  mutedText: {
    color: colors.muted,
    fontSize: 13,
    lineHeight: 19,
    marginBottom: 16,
  },
  bodyText: {
    color: colors.muted,
    fontSize: 14,
    lineHeight: 21,
    marginBottom: 10,
  },
  buttonLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  buttonBusy: {
    opacity: 0.75,
  },
  primaryButton: {
    minHeight: 48,
    borderRadius: 11,
    backgroundColor: colors.blue,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 10,
    paddingHorizontal: 16,
  },
  primaryButtonText: {
    color: colors.surface,
    fontSize: 14,
    fontWeight: '700',
  },
  secondaryButton: {
    minHeight: 48,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 10,
    paddingHorizontal: 16,
  },
  secondaryButtonText: {
    color: colors.blue,
    fontSize: 14,
    fontWeight: '700',
  },
  linkButton: {
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 11,
  },
  linkText: {
    color: colors.blue,
    fontSize: 13,
    fontWeight: '600',
    textAlign: 'center',
  },
  pressed: {
    opacity: 0.82,
  },
  field: {
    marginBottom: 14,
  },
  fieldLabel: {
    color: colors.navy,
    fontSize: 12,
    fontWeight: '600',
    marginBottom: 7,
  },
  input: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    backgroundColor: colors.surface,
    color: colors.navy,
    fontSize: 14,
    paddingHorizontal: 13,
  },
  multilineInput: {
    minHeight: 86,
    textAlignVertical: 'top',
    paddingTop: 12,
  },
  amountField: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 16,
    marginBottom: 18,
    paddingHorizontal: 16,
    paddingBottom: 16,
    paddingTop: 14,
  },
  // A single baseline instead of a boxed input: the rule is the field's edge, and it is what lights
  // up on focus, so the user can see where they are typing without a second border.
  amountInputRow: {
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    flexDirection: 'row',
    gap: 10,
    paddingBottom: 10,
  },
  amountInputRowFocused: {
    borderBottomWidth: 2,
    borderColor: colors.green,
  },
  // Currency belongs to the value, not to a label above it: a tinted badge cannot be skimmed past
  // the way a small "TZS" caption can.
  currencyMark: {
    backgroundColor: colors.cream,
    borderColor: colors.inkHairline,
    borderRadius: 8,
    borderWidth: 1,
    color: colors.muted,
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.6,
    overflow: 'hidden',
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  amountInput: {
    color: colors.ink,
    // Grouped digits move around if the glyphs are proportional; tabular figures keep the number
    // still while it is being typed.
    fontVariant: ['tabular-nums'],
    fontSize: 34,
    fontWeight: '700',
    letterSpacing: -0.8,
    paddingVertical: 2,
  },
  amountReadout: {
    color: colors.muted,
    fontSize: 11,
    marginTop: 8,
  },
  amountPresets: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 14,
  },
  amountPreset: {
    alignItems: 'center',
    backgroundColor: colors.background,
    borderColor: colors.border,
    borderRadius: 16,
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: 32,
    paddingHorizontal: 13,
  },
  amountPresetActive: {
    backgroundColor: colors.greenSoft,
    borderColor: colors.green,
  },
  amountPresetText: {
    color: colors.muted,
    fontSize: 12,
    fontWeight: '700',
  },
  amountPresetTextActive: {
    color: colors.green,
  },
  // The tiles answer "where is this coming from" and the card answers "how much". They were sitting
  // on top of each other. Whichever block follows the tiles now carries the separation itself, so the
  // gap does not change when a provider is picked - see providerNumber below.
  depositGap: {
    height: 22,
  },
  providerNumber: {
    // 16 above keeps the field with the tiles it belongs to; 8 plus the field's own 14 puts 22
    // between the provider block and the amount card.
    marginBottom: 8,
    marginTop: 16,
  },
  providerGrid: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 2,
  },
  providerTile: {
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 4,
    paddingVertical: 13,
    width: '23.5%',
  },
  providerLogo: {
    height: 45,
    width: 60,
  },
  providerTileActive: {
    backgroundColor: colors.greenSoft,
    borderColor: colors.green,
  },
  providerName: {
    color: colors.navy,
    fontSize: 11,
    fontWeight: '600',
    lineHeight: 13,
    marginTop: 8,
    textAlign: 'center',
  },
  providerNameActive: {
    color: colors.ink,
    fontWeight: '700',
  },
  providerBadge: {
    alignItems: 'center',
    backgroundColor: colors.green,
    borderRadius: 8,
    height: 16,
    justifyContent: 'center',
    position: 'absolute',
    right: 6,
    top: 6,
    width: 16,
  },
  depositPreview: {
    alignItems: 'center',
    backgroundColor: colors.greenSoft,
    borderRadius: 14,
    flexDirection: 'row',
    gap: 10,
    justifyContent: 'space-between',
    marginTop: 16,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  depositPreviewCopy: {
    flex: 1,
  },
  depositPreviewLabel: {
    color: colors.muted,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  depositPreviewMeta: {
    color: colors.navy,
    fontSize: 11,
    marginTop: 3,
  },
  depositPreviewAmount: {
    color: colors.green,
    fontSize: 16,
    fontWeight: '800',
  },
  // --- send flow: destination tabs, bank picker, destination chip -------------------------------
  // A segmented control, not two cards: the choice is exclusive and binary, and the fields beneath it
  // change shape, so the control has to read as one lane of two.
  channelTabs: {
    backgroundColor: colors.background,
    borderColor: colors.border,
    borderRadius: 13,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 4,
    marginBottom: 9,
    marginTop: 2,
    padding: 4,
  },
  channelTab: {
    alignItems: 'center',
    borderColor: 'transparent',
    borderRadius: 10,
    borderWidth: 1,
    flex: 1,
    flexDirection: 'row',
    gap: 7,
    justifyContent: 'center',
    minHeight: 42,
  },
  channelTabActive: {
    backgroundColor: colors.surface,
    borderColor: colors.blue,
  },
  channelTabLabel: {
    color: colors.muted,
    fontSize: 13,
    fontWeight: '700',
  },
  channelTabLabelActive: {
    color: colors.navy,
  },
  // What the chosen lane actually does, in one line, above the fields it changes.
  channelHint: {
    color: colors.muted,
    fontSize: 11.5,
    lineHeight: 17,
    marginBottom: 14,
  },
  bankTrigger: {
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: 10,
    borderWidth: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 48,
    paddingHorizontal: 13,
  },
  bankTriggerFilled: {
    borderColor: colors.blue,
  },
  // The open list hangs off the trigger, so the seam between them is removed rather than doubled.
  bankTriggerOpen: {
    borderBottomLeftRadius: 0,
    borderBottomRightRadius: 0,
    borderBottomWidth: 0,
  },
  bankChosen: {
    flex: 1,
    flexDirection: 'row',
  },
  bankTriggerText: {
    color: colors.navy,
    fontSize: 14,
    fontWeight: '600',
  },
  bankTriggerPlaceholder: {
    color: colors.muted,
    fontSize: 14,
  },
  bankChevron: {
    paddingLeft: 8,
  },
  bankList: {
    backgroundColor: colors.surface,
    borderColor: colors.blue,
    borderBottomLeftRadius: 12,
    borderBottomRightRadius: 12,
    borderTopWidth: 1,
    borderWidth: 1,
    marginTop: -1,
    overflow: 'hidden',
  },
  bankRow: {
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
    flexDirection: 'row',
    gap: 11,
    paddingHorizontal: 12,
    paddingVertical: 11,
  },
  bankRowActive: {
    backgroundColor: colors.blueSoft,
  },
  bankRowLast: {
    borderBottomWidth: 0,
  },
  // Letters, not artwork: no licence covers these marks, so the tile says so instead of imitating one.
  bankMark: {
    borderRadius: 8,
    color: colors.surface,
    fontSize: 9,
    fontWeight: '800',
    height: 30,
    letterSpacing: 0.3,
    lineHeight: 30,
    overflow: 'hidden',
    textAlign: 'center',
    width: 34,
  },
  bankRowName: {
    color: colors.navy,
    flex: 1,
    fontSize: 13.5,
    fontWeight: '600',
  },
  bankRowTail: {
    width: 15,
  },
  destinationChip: {
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: 13,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 11,
    marginBottom: 16,
    paddingHorizontal: 13,
    paddingVertical: 12,
  },
  destinationLogo: {
    height: 26,
    width: 34,
  },
  destinationMark: {
    borderRadius: 8,
    color: colors.surface,
    fontSize: 9.5,
    fontWeight: '800',
    height: 30,
    letterSpacing: 0.3,
    lineHeight: 30,
    overflow: 'hidden',
    textAlign: 'center',
    width: 36,
  },
  destinationCopy: {
    flex: 1,
  },
  destinationName: {
    color: colors.navy,
    fontSize: 14,
    fontWeight: '700',
  },
  destinationDetail: {
    color: colors.muted,
    fontSize: 11.5,
    marginTop: 2,
  },
  costNote: {
    color: colors.muted,
    fontSize: 11.5,
    marginBottom: 14,
    marginTop: -6,
  },
  costNoteWarn: {
    color: colors.red,
    fontSize: 11.5,
    fontWeight: '600',
    marginBottom: 14,
    marginTop: -6,
  },
  // Step label with its progress track: the fraction and the remainder, at a glance.
  stepHead: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 9,
    marginBottom: 2,
  },
  stepTrack: {
    flexDirection: 'row',
    gap: 4,
  },
  stepPip: {
    backgroundColor: colors.border,
    borderRadius: 2,
    height: 4,
    width: 20,
  },
  stepPipOn: {
    backgroundColor: colors.blue,
  },
  summaryMonogram: {
    borderRadius: 6,
    color: colors.surface,
    fontSize: 8,
    fontWeight: '800',
    height: 22,
    letterSpacing: 0.2,
    lineHeight: 22,
    overflow: 'hidden',
    textAlign: 'center',
    width: 27,
  },
  helperText: {
    color: colors.muted,
    fontSize: 11,
    marginTop: 7,
  },
  lockBadge: {
    width: 42,
    height: 42,
    borderRadius: 12,
    backgroundColor: colors.blueSoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  badgeGlyph: {
    color: colors.blue,
    fontSize: 21,
    fontWeight: '700',
  },
  codeRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 4,
    marginBottom: 18,
  },
  infoBannerBase: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    borderRadius: 12,
    padding: 12,
    marginVertical: 12,
  },
  infoBanner: {
    backgroundColor: colors.blueSoft,
  },
  infoBannerSuccess: {
    backgroundColor: colors.greenSoft,
  },
  infoBannerWarning: {
    backgroundColor: colors.amberSoft,
  },
  infoIcon: {
    width: 17,
    height: 17,
    borderWidth: 1.5,
    borderColor: colors.blue,
    borderRadius: 9,
    color: colors.blue,
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '700',
    textAlign: 'center',
    marginRight: 8,
    overflow: 'hidden',
  },
  infoCopy: {
    flex: 1,
  },
  infoTitle: {
    color: colors.blue,
    fontSize: 12,
    fontWeight: '700',
    marginBottom: 4,
  },
  infoTitleSuccess: {
    color: colors.green,
    borderColor: colors.green,
  },
  infoTitleWarning: {
    color: colors.amber,
    borderColor: colors.amber,
  },
  infoMessage: {
    color: colors.muted,
    fontSize: 11,
    lineHeight: 16,
  },
  successMessage: {
    color: colors.green,
    fontSize: 12,
    textAlign: 'center',
    marginVertical: 8,
  },
  errorMessage: {
    color: colors.red,
    fontSize: 12,
    textAlign: 'center',
    marginVertical: 8,
  },
  greetingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  roundButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.border,
  },
  roundButtonGlyph: {
    color: colors.navy,
    fontSize: 19,
  },

  cardTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  balanceLabel: {
    color: '#DCE7FF',
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  balanceEye: {
    color: colors.surface,
    fontSize: 18,
  },
  balanceAmount: {
    color: colors.surface,
    fontSize: 27,
    fontWeight: '700',
    marginTop: 12,
  },
  balanceCaption: {
    color: '#DCE7FF',
    fontSize: 11,
    marginTop: 4,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 10,
    marginBottom: 8,
  },
  sectionTitle: {
    color: colors.navy,
    fontSize: 15,
    fontWeight: '700',
  },
  actionGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginBottom: 15,
  },




  featureRow: {
    minHeight: 64,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
    paddingVertical: 9,
    paddingHorizontal: 4,
  },
  featureGlyphWrap: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.blueSoft,
    marginRight: 11,
  },
  featureGlyph: {
    color: colors.blue,
    fontSize: 17,
    fontWeight: '700',
  },
  featureCopy: {
    flex: 1,
  },
  rowTitle: {
    color: colors.navy,
    fontSize: 13,
    fontWeight: '600',
  },
  rowDetail: {
    color: colors.muted,
    fontSize: 11,
    lineHeight: 16,
    marginTop: 2,
  },
  chevron: {
    color: colors.muted,
    fontSize: 24,
    paddingHorizontal: 7,
  },






  summaryCard: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    paddingHorizontal: 13,
    paddingVertical: 4,
    marginBottom: 12,
  },
  summaryLine: {
    minHeight: 42,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
    gap: 12,
  },
  summaryLineStrong: {
    borderBottomWidth: 0,
  },
  summaryLabel: {
    flex: 1,
    color: colors.muted,
    fontSize: 12,
  },
  summaryValueGroup: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'flex-end',
  },
  summaryLogo: {
    height: 22,
    width: 22,
  },
  summaryValue: {
    flex: 1,
    color: colors.navy,
    fontSize: 12,
    fontWeight: '600',
    textAlign: 'right',
  },
  summaryStrong: {
    color: colors.navy,
    fontWeight: '700',
  },
  stepLabel: {
    color: colors.blue,
    fontSize: 10,
    fontWeight: '700',
    marginBottom: 10,
  },
  providerList: {
    marginTop: 4,
    marginBottom: 12,
    overflow: 'hidden',
    borderRadius: 12,
  },
  filterRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 10,
  },
  filterChip: {
    minHeight: 34,
    justifyContent: 'center',
    paddingHorizontal: 14,
    borderRadius: 18,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: 8,
  },
  filterChipSelected: {
    backgroundColor: colors.blue,
    borderColor: colors.blue,
  },
  filterChipText: {
    color: colors.muted,
    fontSize: 12,
    fontWeight: '600',
  },
  filterChipTextSelected: {
    color: colors.surface,
  },
  statusBadge: {
    alignSelf: 'flex-start',
    borderRadius: 12,
    paddingHorizontal: 9,
    paddingVertical: 4,
    marginTop: 5,
  },
  statusBadgeText: {
    fontSize: 10,
    fontWeight: '700',
  },
  badgeGreen: {
    backgroundColor: colors.greenSoft,
  },
  badgeTextGreen: {
    color: colors.green,
  },
  badgeAmber: {
    backgroundColor: colors.amberSoft,
  },
  badgeTextAmber: {
    color: colors.amber,
  },
  badgeRed: {
    backgroundColor: colors.redSoft,
  },
  badgeTextRed: {
    color: colors.red,
  },
  listCard: {
    backgroundColor: colors.surface,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingBottom: 10,
    marginVertical: 8,
  },
  escrowIcon: {
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 15,
    backgroundColor: colors.blueSoft,
    marginBottom: 12,
  },
  settingRow: {
    minHeight: 68,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.surface,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
    paddingVertical: 10,
    gap: 12,
  },
  settingCopy: {
    flex: 1,
  },
  toggle: {
    width: 44,
    height: 26,
    borderRadius: 13,
    backgroundColor: '#CBD5E1',
    justifyContent: 'center',
    padding: 3,
  },
  toggleOn: {
    backgroundColor: colors.blue,
    alignItems: 'flex-end',
  },
  toggleKnob: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: colors.surface,
  },
  toggleKnobOn: {
    alignSelf: 'flex-end',
  },
  notificationRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: colors.surface,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
    paddingVertical: 14,
    gap: 10,
  },
  notificationLoading: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 18,
  },
  notificationUnreadDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.blue,
    marginTop: 6,
  },
  notificationGlyph: {
    width: 34,
    height: 34,
    borderRadius: 11,
    backgroundColor: colors.blueSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  profileHero: {
    alignItems: 'center',
    paddingVertical: 14,
    marginBottom: 10,
  },
  avatar: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: colors.blueSoft,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 10,
  },
  avatarText: {
    color: colors.blue,
    fontSize: 25,
    fontWeight: '700',
  },
  walletCard: {
    backgroundColor: colors.blue,
    padding: 18,
    borderRadius: 14,
    marginBottom: 16,
  },
  receiptHero: {
    alignItems: 'center',
    paddingBottom: 6,
    paddingTop: 18,
  },
  // Named apart from the older receiptAmount container style, which wraps an amount in a card.
  receiptHeroAmount: {
    color: colors.ink,
    fontVariant: ['tabular-nums'],
    fontSize: 34,
    fontWeight: '800',
    letterSpacing: -1,
    marginTop: 2,
  },
  receiptCaption: {
    color: colors.muted,
    fontSize: 12,
    marginTop: 6,
    textAlign: 'center',
  },
  receiptCard: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: 18,
    borderWidth: 1,
    marginBottom: 4,
    marginTop: 6,
  },
  receiptCardTop: {
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    paddingHorizontal: 16,
    paddingTop: 4,
  },
  receiptCardBottom: {
    borderBottomLeftRadius: 18,
    borderBottomRightRadius: 18,
    paddingHorizontal: 16,
  },
  receiptRow: {
    alignItems: 'flex-start',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    flexDirection: 'row',
    gap: 14,
    justifyContent: 'space-between',
    paddingVertical: 12,
  },
  receiptRowLabel: {
    color: colors.muted,
    fontSize: 12,
  },
  receiptRowValue: {
    color: colors.navy,
    flex: 1,
    fontSize: 12.5,
    fontWeight: '600',
    textAlign: 'right',
  },
  receiptRowValueStrong: {
    color: colors.ink,
    fontSize: 14,
    fontVariant: ['tabular-nums'],
    fontWeight: '800',
  },
  receiptStatusRow: {
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 12,
  },
  receiptStatusPill: {
    borderRadius: 11,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  receiptStatusDone: {
    backgroundColor: colors.greenSoft,
  },
  receiptStatusPending: {
    backgroundColor: colors.amberSoft,
  },
  receiptStatusFailed: {
    backgroundColor: colors.redSoft,
  },
  receiptStatusText: {
    fontSize: 11,
    fontWeight: '700',
  },
  // The tear: two notches punched in the page colour over the card edge, joined by a dashed rule.
  // Three sibling views, because RN clips a child that overhangs a card with rounded corners.
  receiptTear: {
    alignItems: 'center',
    flexDirection: 'row',
    marginTop: -1,
  },
  receiptTearLine: {
    borderStyle: 'dashed',
    borderTopColor: colors.border,
    borderTopWidth: 1,
    flex: 1,
    // Inset so the dashes stop at the notches instead of running underneath them.
    marginHorizontal: 7,
  },
  receiptNotch: {
    backgroundColor: colors.background,
    borderColor: colors.border,
    borderRadius: 9,
    borderWidth: 1,
    height: 18,
    marginLeft: -10,
    marginRight: -10,
    width: 18,
    // Without this the dashed rule paints over the left notch, which is drawn before it.
    zIndex: 2,
  },
  receiptActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 16,
  },
  receiptAction: {
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: 12,
    borderWidth: 1,
    flex: 1,
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'center',
    minHeight: 48,
  },
  receiptActionText: {
    color: colors.navy,
    fontSize: 13,
    fontWeight: '700',
  },
  receiptActionBusy: {
    opacity: 0.6,
  },
  receiptNotice: {
    color: colors.muted,
    fontSize: 11.5,
    marginTop: 10,
    textAlign: 'center',
  },
  successMark: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: colors.greenSoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 13,
  },
  successMarkRing: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.green,
    alignItems: 'center',
    justifyContent: 'center',
  },
  successGlyph: {
    color: colors.green,
    fontSize: 25,
    fontWeight: '700',
  },
  receiptTitle: {
    color: colors.navy,
    fontSize: 20,
    fontWeight: '700',
    marginBottom: 10,
  },
  amountLarge: {
    color: colors.navy,
    fontSize: 25,
    fontWeight: '700',
    marginVertical: 6,
  },
  receiptAmount: {
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: 14,
    padding: 18,
    marginBottom: 14,
  },
  emptyState: {
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: 14,
    padding: 22,
    marginVertical: 12,
  },

  // ---- Auth redesign ----
  splash: {
    flex: 1,
    backgroundColor: colors.ink,
  },
  splashImage: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    width: '100%',
    height: '100%',
  },
  scrimWrap: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  scrimTop: {
    flex: 30,
  },
  scrimMiddle: {
    flex: 25,
  },
  scrimBottom: {
    flex: 45,
  },
  scrimBand: {
    flex: 1,
    backgroundColor: colors.ink,
  },
  splashTop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 24,
    paddingTop: 64,
  },
  splashWordmark: {
    color: colors.surface,
    fontSize: 26,
    fontWeight: '800',
    letterSpacing: -0.5,
  },
  splashEdition: {
    color: colors.whiteSoft,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 2.4,
    marginTop: 6,
  },
  splashBottom: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 24,
    paddingBottom: 44,
  },
  splashDots: {
    flexDirection: 'row',
    gap: 6,
    marginBottom: 18,
  },
  splashDot: {
    width: 22,
    height: 3,
    borderRadius: 2,
    backgroundColor: colors.whiteFaint,
  },
  splashDotActive: {
    backgroundColor: colors.surface,
  },
  splashHeadline: {
    color: colors.surface,
    fontSize: 34,
    fontWeight: '800',
    letterSpacing: -0.8,
    lineHeight: 40,
  },
  splashTagline: {
    color: colors.whiteSoft,
    fontSize: 14,
    lineHeight: 21,
    marginTop: 10,
  },
  splashHint: {
    color: colors.whiteFaint,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.8,
    marginTop: 22,
  },
  welcome: {
    flex: 1,
    backgroundColor: colors.paper,
  },
  welcomePhoto: {
    height: '46%',
    backgroundColor: colors.ink,
  },
  welcomeImage: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    width: '100%',
    height: '100%',
  },
  welcomePhotoScrim: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: colors.scrim,
  },
  welcomePhotoTop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 24,
    paddingTop: 64,
  },
  welcomePanel: {
    flex: 1,
    paddingHorizontal: 24,
    paddingTop: 28,
    paddingBottom: 28,
  },
  kicker: {
    color: colors.clay,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 2.2,
    marginBottom: 12,
  },
  authHeadline: {
    color: colors.ink,
    fontSize: 30,
    fontWeight: '800',
    letterSpacing: -0.7,
    lineHeight: 36,
  },
  authSub: {
    color: colors.muted,
    fontSize: 14,
    lineHeight: 21,
    marginTop: 10,
    marginBottom: 24,
  },
  finePrint: {
    color: colors.muted,
    fontSize: 11,
    lineHeight: 16,
    textAlign: 'center',
    marginTop: 18,
  },
  authPage: {
    flex: 1,
    backgroundColor: colors.paper,
  },
  authTopBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 56,
    paddingBottom: 14,
  },
  authBackButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.inkHairline,
    alignItems: 'center',
    justifyContent: 'center',
  },
  authBackArrow: {
    color: colors.ink,
    fontSize: 26,
    lineHeight: 28,
    marginTop: -3,
  },
  authTopSpacer: {
    width: 36,
  },
  authWordmark: {
    color: colors.ink,
    fontSize: 17,
    fontWeight: '800',
    letterSpacing: -0.3,
  },
  authStep: {
    color: colors.muted,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.2,
  },
  authContent: {
    paddingHorizontal: 24,
    paddingTop: 12,
    paddingBottom: 32,
  },
  authMethodCaption: {
    color: colors.muted,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.6,
    marginTop: 18,
  },
  authMethodRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    borderBottomWidth: 1,
    borderBottomColor: colors.inkHairline,
    marginTop: 6,
  },
  authMethodTab: {
    paddingRight: 22,
    paddingBottom: 8,
  },
  authMethodDivider: {
    width: 1,
    backgroundColor: colors.inkHairline,
    marginRight: 22,
  },
  authMethodLabel: {
    color: colors.muted,
    fontSize: 13,
    fontWeight: '700',
    letterSpacing: 1.2,
  },
  authMethodLabelActive: {
    color: colors.ink,
  },
  authMethodBar: {
    height: 2,
    marginTop: 8,
    backgroundColor: 'transparent',
  },
  authMethodBarActive: {
    backgroundColor: colors.clay,
  },
  authFieldHint: {
    color: colors.muted,
    fontSize: 11,
    marginTop: -8,
    marginBottom: 4,
  },
  authField: {
    marginBottom: 16,
  },
  authFieldLabel: {
    color: colors.ink,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1.4,
    marginBottom: 8,
  },
  authInput: {
    minHeight: 52,
    borderWidth: 1,
    borderColor: colors.inkHairline,
    borderRadius: 12,
    backgroundColor: colors.surface,
    color: colors.ink,
    fontSize: 15,
    paddingHorizontal: 14,
  },
  authInputFocused: {
    borderColor: colors.clay,
    borderWidth: 1.5,
  },
  authPrimaryButton: {
    minHeight: 52,
    borderRadius: 12,
    backgroundColor: colors.ink,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 8,
    paddingHorizontal: 16,
  },
  authPrimaryButtonText: {
    color: colors.surface,
    fontSize: 15,
    fontWeight: '700',
  },
  authGhostButton: {
    minHeight: 52,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.inkHairline,
    backgroundColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 10,
    paddingHorizontal: 16,
  },
  authGhostButtonText: {
    color: colors.ink,
    fontSize: 15,
    fontWeight: '700',
  },
  authLink: {
    alignSelf: 'center',
    paddingHorizontal: 10,
    paddingVertical: 12,
  },
  authLinkText: {
    color: colors.clay,
    fontSize: 13,
    fontWeight: '700',
    textAlign: 'center',
  },
  authSwitch: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 14,
  },
  authSwitchText: {
    color: colors.muted,
    fontSize: 13,
  },
  authCodeInput: {
    flex: 1,
    height: 56,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.inkHairline,
    borderRadius: 12,
    color: colors.ink,
    fontSize: 20,
    fontWeight: '800',
    textAlign: 'center',
  },
  authNote: {
    borderTopWidth: 1,
    borderTopColor: colors.inkHairline,
    paddingTop: 14,
    marginTop: 22,
  },
  authNoteTitle: {
    color: colors.ink,
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 0.6,
    marginBottom: 4,
  },
  authNoteMessage: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 18,
  },
  reviewCard: {
    backgroundColor: colors.cream,
    borderRadius: 14,
    padding: 18,
    marginBottom: 20,
  },
  reviewStatus: {
    color: colors.clay,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 2,
    marginBottom: 8,
  },
  reviewName: {
    color: colors.ink,
    fontSize: 17,
    fontWeight: '800',
    letterSpacing: -0.3,
  },
  reviewDetail: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 18,
    marginTop: 4,
  },
  // --- Home dashboard (card-led layout) ---
  homeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginTop: 6,
  },
  // Sized to the header's back/brand control so the top row stays on one visual line.
  accountButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  accountInitials: {
    color: colors.surface,
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
  homeGreeting: {
    flex: 1,
  },
  homeKicker: {
    color: colors.muted,
    fontSize: 12,
    fontWeight: '600',
  },
  homeName: {
    color: colors.navy,
    fontSize: 18,
    fontWeight: '800',
    letterSpacing: -0.2,
    marginTop: 1,
  },
  walletPanel: {
    backgroundColor: colors.blueDark,
    borderRadius: 24,
    padding: 20,
    marginTop: 16,
    overflow: 'hidden',
  },
  /*
   * React Native core has no LinearGradient and I am not adding a native module for this, so the
   * reference's gradient card is built from two translucent overlays instead of a fake CSS value.
   */
  walletSheen: {
    position: 'absolute',
    top: -70,
    right: -60,
    width: 230,
    height: 230,
    borderRadius: 115,
    backgroundColor: 'rgba(255,255,255,0.10)',
  },
  walletTopRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
  },
  walletLabel: {
    color: 'rgba(255,255,255,0.66)',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.8,
  },
  walletOwner: {
    color: colors.surface,
    fontSize: 16,
    fontWeight: '700',
    marginTop: 4,
  },
  walletToggle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(255,255,255,0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },

  walletAmount: {
    color: colors.surface,
    fontSize: 32,
    fontWeight: '800',
    letterSpacing: -0.8,
    marginTop: 22,
  },
  walletMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 16,
  },
  walletMask: {
    color: 'rgba(255,255,255,0.72)',
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.6,
  },
  walletChips: {
    flexDirection: 'row',
    gap: 6,
  },
  walletChip: {
    backgroundColor: 'rgba(255,255,255,0.18)',
    borderRadius: 999,
    paddingVertical: 5,
    paddingHorizontal: 10,
  },
  walletChipText: {
    color: colors.surface,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.8,
  },

















  // The dock is the only pinned bar now, so it keeps the tab bar's surface-and-hairline treatment:
  // bottom-anchored chrome reads as navigation rather than a card that fell down the page.
  // Pinned chrome costs viewport, and Home needs it for the chart and activity list, so the dock
  // stays short - ~76dp plus the gesture inset it now absorbs.
  dock: {
    flexDirection: 'row',
    backgroundColor: colors.surface,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
    paddingHorizontal: 8,
    paddingTop: 8,
    paddingBottom: 6,
    gap: 4,
  },
  dockAction: {
    flex: 1,
    alignItems: 'center',
    gap: 4,
  },
  dockChip: {
    width: 34,
    height: 34,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dockLabel: {
    color: colors.navy,
    fontSize: 10,
    fontWeight: '700',
    textAlign: 'center',
    lineHeight: 12,
    // Three of the four labels fit one line, "Protected payment" needs two. Reserving both lines
    // for every label is what keeps the four chips on one baseline - without it the icons sit at
    // three different heights.
    height: 24,
  },
  heroBand: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.ink,
    borderRadius: 22,
    padding: 18,
    marginTop: 14,
    gap: 16,
  },
  heroMotif: {
    width: 62,
    height: 62,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroRing: {
    position: 'absolute',
    width: 62,
    height: 62,
    borderRadius: 31,
    borderWidth: 1,
    borderColor: 'rgba(217,164,65,0.45)',
  },
  heroRingInner: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: colors.clay,
    alignItems: 'center',
    justifyContent: 'center',
  },

  heroCopy: {
    flex: 1,
  },
  heroKicker: {
    color: colors.gold,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.6,
  },
  heroTitle: {
    color: colors.surface,
    fontSize: 20,
    fontWeight: '800',
    letterSpacing: -0.3,
    marginTop: 4,
  },
  heroBody: {
    color: colors.whiteSoft,
    fontSize: 12,
    lineHeight: 17,
    marginTop: 5,
  },
  heroCta: {
    color: colors.gold,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.3,
    marginTop: 10,
  },
  // --- Icons ---


  // --- Spending chart ---
  chartCard: {
    backgroundColor: colors.surface,
    borderRadius: 22,
    padding: 18,
    marginTop: 14,
    borderWidth: 1,
    borderColor: colors.border,
  },
  chartHead: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
  },
  chartHeadText: {
    flex: 1,
  },
  chartKicker: {
    color: colors.muted,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.6,
  },
  chartTotal: {
    color: colors.ink,
    fontSize: 26,
    fontWeight: '800',
    letterSpacing: -0.6,
    marginTop: 4,
  },
  chartSub: {
    color: colors.muted,
    fontSize: 11,
    marginTop: 3,
  },
  chartInPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.greenSoft,
    borderRadius: 999,
    paddingVertical: 6,
    paddingHorizontal: 11,
    marginTop: 4,
  },
  chartInGlyph: {
    color: colors.green,
    fontSize: 12,
    fontWeight: '800',
  },
  chartInText: {
    color: colors.green,
    fontSize: 11,
    fontWeight: '800',
  },

  /* Two hairlines give the columns a scale to be read against. */






  chartHeadSide: {
    alignItems: 'flex-end',
    gap: 8,
    marginTop: 4,
  },
  chartDelta: {
    borderWidth: 1,
    borderRadius: 999,
    paddingVertical: 4,
    paddingHorizontal: 9,
  },
  chartDeltaUp: {
    backgroundColor: colors.amberSoft,
    borderColor: 'rgba(154,103,0,0.18)',
  },
  chartDeltaDown: {
    backgroundColor: colors.greenSoft,
    borderColor: 'rgba(23,132,84,0.18)',
  },
  chartDeltaText: {
    fontSize: 10,
    fontWeight: '800',
  },
  chartDeltaTextUp: {
    color: colors.amber,
  },
  chartDeltaTextDown: {
    color: colors.green,
  },
  chartReset: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 999,
    paddingVertical: 4,
    paddingHorizontal: 9,
  },
  chartResetText: {
    color: colors.muted,
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 1,
  },
  chartPlot: {
    marginTop: 14,
    position: 'relative',
  },
  chartLayer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  /* Value axis: hairline across the plot with its amount on the left, baseline stronger. */
  chartTick: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: 12,
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: -6,
  },
  chartTickBase: {
    height: 13,
  },
  chartTickText: {
    width: 26,
    color: colors.muted,
    fontSize: 9,
    fontWeight: '700',
    textAlign: 'left',
  },
  chartTickLine: {
    flex: 1,
    height: 1,
    backgroundColor: colors.border,
  },
  chartTickLineBase: {
    backgroundColor: colors.creamDeep,
  },
  chartAreaSlab: {
    position: 'absolute',
    backgroundColor: 'rgba(40,93,218,0.07)',
  },
  /* Two stacked alphas stand in for the vertical gradient fade a charting library would use. */
  chartAreaDepth: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: '55%',
    backgroundColor: 'rgba(40,93,218,0.07)',
  },
  chartSegment: {
    position: 'absolute',
    height: LINE_WIDTH,
    borderRadius: LINE_WIDTH,
    backgroundColor: colors.blue,
  },
  chartDotHit: {
    position: 'absolute',
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chartDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.surface,
    borderWidth: 2,
    borderColor: colors.blue,
  },
  chartDotPeak: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: colors.blue,
  },
  chartDotActive: {
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: colors.ink,
    borderColor: colors.surface,
    borderWidth: 3,
  },
  chartCallout: {
    position: 'absolute',
    width: 68,
    alignItems: 'center',
  },
  chartCalloutText: {
    color: colors.navy,
    fontSize: 11,
    fontWeight: '800',
    backgroundColor: colors.cream,
    borderRadius: 6,
    paddingVertical: 3,
    paddingHorizontal: 6,
    overflow: 'hidden',
    textAlign: 'center',
  },
  chartAxisLabel: {
    position: 'absolute',
    bottom: 0,
    width: 52,
    color: colors.muted,
    fontSize: 10,
    fontWeight: '600',
    textAlign: 'center',
  },
  chartLegend: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 14,
    marginTop: 16,
    paddingTop: 14,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  legendDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  legendLabel: {
    color: colors.navy,
    fontSize: 11,
    fontWeight: '700',
  },
  chartEmpty: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 18,
    marginTop: 16,
  },
  // --- Recent activity card ---
  activityCard: {
    backgroundColor: colors.surface,
    borderRadius: 22,
    marginTop: 12,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 16,
    paddingVertical: 6,
    overflow: 'hidden',
  },
  activityGroup: {
    paddingVertical: 8,
  },
  activityDay: {
    color: colors.muted,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.4,
    marginBottom: 4,
  },
  txRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 13,
  },
  txRowDivided: {
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  txIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  txIconIn: {
    backgroundColor: colors.greenSoft,
  },
  txIconOut: {
    backgroundColor: colors.blueSoft,
  },
  txIconBill: {
    backgroundColor: colors.claySoft,
  },
  txIconWait: {
    backgroundColor: colors.amberSoft,
  },





  txBody: {
    flex: 1,
  },
  txTitle: {
    color: colors.navy,
    fontSize: 14,
    fontWeight: '700',
    letterSpacing: -0.1,
  },
  txMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 3,
  },
  txDetail: {
    color: colors.muted,
    fontSize: 11,
    flexShrink: 1,
  },
  txPending: {
    backgroundColor: colors.amberSoft,
    borderRadius: 999,
    paddingVertical: 2,
    paddingHorizontal: 7,
  },
  txPendingText: {
    color: colors.amber,
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.4,
  },
  txRight: {
    alignItems: 'flex-end',
  },
  txAmount: {
    color: colors.ink,
    fontSize: 14,
    fontWeight: '800',
    letterSpacing: -0.2,
  },
  txAmountIn: {
    color: colors.green,
  },
  txClock: {
    color: colors.muted,
    fontSize: 10,
    marginTop: 3,
  },
  // --- Protected Payment (engine-driven) ---
  ppEmptyPitch: {
    backgroundColor: colors.ink,
    borderRadius: 16,
    padding: 18,
    marginTop: 14,
  },
  ppEmptyPitchTitle: {
    color: colors.surface,
    fontSize: 17,
    fontWeight: '800',
    letterSpacing: -0.2,
  },
  ppEmptyPitchBody: {
    color: colors.whiteSoft,
    fontSize: 13,
    lineHeight: 19,
    marginTop: 6,
  },
  ppEmptyPitchCta: {
    color: colors.gold,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1.4,
    marginTop: 14,
  },
  ppFocusCard: {
    backgroundColor: colors.cream,
    borderRadius: 16,
    padding: 18,
    marginTop: 14,
    borderTopWidth: 3,
    borderTopColor: colors.clay,
  },
  ppFocusTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  ppFocusKicker: {
    color: colors.clay,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.6,
  },
  ppFocusState: {
    color: colors.ink,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.2,
  },
  ppFocusAmount: {
    color: colors.ink,
    fontSize: 26,
    fontWeight: '800',
    letterSpacing: -0.6,
    marginTop: 10,
  },
  ppFocusTitle: {
    color: colors.navy,
    fontSize: 14,
    fontWeight: '600',
    marginTop: 4,
  },
  ppFocusNote: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 17,
    marginTop: 8,
  },
  ppSummaryCard: {
    backgroundColor: colors.ink,
    borderRadius: 16,
    padding: 18,
    marginTop: 16,
  },
  ppSummaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  ppSummaryItem: {
    flex: 1,
  },
  ppSummaryDivider: {
    width: 1,
    alignSelf: 'stretch',
    backgroundColor: colors.whiteHairline,
    marginHorizontal: 14,
  },
  ppSummaryLabel: {
    color: colors.gold,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.6,
  },
  ppSummaryValue: {
    color: colors.surface,
    fontSize: 22,
    fontWeight: '800',
    letterSpacing: -0.4,
    marginTop: 6,
  },
  ppListCard: {
    backgroundColor: colors.surface,
    borderRadius: 14,
    padding: 16,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: colors.inkHairline,
  },
  ppListTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  ppListRef: {
    color: colors.muted,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.2,
  },
  ppListState: {
    color: colors.clay,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.4,
  },
  ppListTitle: {
    color: colors.ink,
    fontSize: 16,
    fontWeight: '700',
    marginTop: 8,
  },
  ppListAmount: {
    color: colors.navy,
    fontSize: 13,
    marginTop: 4,
  },
  ppListFrozen: {
    color: colors.red,
    fontSize: 12,
    fontWeight: '600',
    marginTop: 4,
  },
  ppHubCard: {
    backgroundColor: colors.ink,
    borderRadius: 18,
    padding: 20,
    marginTop: 14,
  },
  ppHubState: {
    color: colors.gold,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.6,
  },
  ppHubTitle: {
    color: colors.surface,
    fontSize: 24,
    lineHeight: 30,
    fontWeight: '700',
    marginTop: 10,
  },
  ppHubAmount: {
    color: colors.surface,
    fontSize: 28,
    fontWeight: '800',
    marginTop: 12,
  },
  ppHubMeta: {
    color: colors.whiteSoft,
    fontSize: 12,
    marginTop: 8,
  },
  ppTimeline: {
    marginTop: 22,
  },
  ppTimelineRow: {
    flexDirection: 'row',
  },
  ppTimelineGutter: {
    width: 24,
    alignItems: 'center',
  },
  ppTimelineDot: {
    width: 14,
    height: 14,
    borderRadius: 7,
    borderWidth: 2,
    borderColor: colors.inkHairline,
    backgroundColor: colors.surface,
    marginTop: 2,
  },
  ppTimelineDotDone: {
    backgroundColor: colors.ink,
    borderColor: colors.ink,
  },
  ppTimelineDotCurrent: {
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: colors.clay,
    borderColor: colors.clay,
  },
  ppTimelineLine: {
    flex: 1,
    width: 2,
    minHeight: 26,
    backgroundColor: colors.inkHairline,
    marginVertical: 3,
  },
  ppTimelineLineDone: {
    backgroundColor: colors.ink,
  },
  ppTimelineCopy: {
    flex: 1,
    paddingLeft: 14,
    paddingBottom: 18,
  },
  ppTimelineLabel: {
    color: colors.ink,
    fontSize: 15,
    fontWeight: '600',
  },
  ppTimelineLabelCurrent: {
    color: colors.clay,
    fontWeight: '800',
  },
  ppTimelineLabelTodo: {
    color: colors.muted,
    fontWeight: '500',
  },
  ppTimelineDetail: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 17,
    marginTop: 3,
  },
  ppFeeCard: {
    backgroundColor: colors.cream,
    borderRadius: 14,
    padding: 16,
    marginTop: 18,
  },
  ppFeeRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 5,
  },
  ppFeeLabel: {
    color: colors.muted,
    fontSize: 13,
  },
  ppFeeValue: {
    color: colors.ink,
    fontSize: 14,
    fontWeight: '600',
  },
  ppFeeValueStrong: {
    color: colors.ink,
    fontSize: 16,
    fontWeight: '800',
  },
  ppFeeDivider: {
    height: 1,
    backgroundColor: colors.creamDeep,
    marginVertical: 6,
  },
  ppFinePrint: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 18,
    marginTop: 14,
  },
  ppAction: {
    borderRadius: 12,
    paddingVertical: 15,
    paddingHorizontal: 16,
    marginBottom: 10,
    borderWidth: 1,
  },
  ppActionPrimary: {
    backgroundColor: colors.ink,
    borderColor: colors.ink,
  },
  ppActionGhost: {
    backgroundColor: colors.surface,
    borderColor: colors.inkHairline,
  },
  ppActionDanger: {
    backgroundColor: colors.claySoft,
    borderColor: colors.clay,
  },
  ppActionText: {
    color: colors.navy,
    fontSize: 14,
    fontWeight: '700',
    textAlign: 'center',
  },
  ppActionTextPrimary: {
    color: colors.surface,
  },
  ppActionTextDanger: {
    color: colors.clay,
  },
  ppBlockedReason: {
    color: colors.red,
    fontSize: 12,
    lineHeight: 18,
    marginBottom: 10,
  },
  disputeReasons: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 14,
  },
  ppFrozenNote: {
    color: colors.clay,
    fontSize: 13,
    fontWeight: '700',
    marginTop: 10,
  },
  ppDisputeCard: {
    backgroundColor: colors.claySoft,
    borderRadius: 12,
    padding: 16,
  },
  ppDisputeRef: {
    color: colors.ink,
    fontSize: 14,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  ppDisputeMeta: {
    color: colors.clay,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1,
    marginTop: 4,
  },
  ppDisputeAmount: {
    color: colors.ink,
    fontSize: 17,
    fontWeight: '800',
    marginTop: 8,
  },
  ppDisputeDetail: {
    color: colors.navy,
    fontSize: 13,
    lineHeight: 19,
    marginTop: 8,
  },
  ppDisputeDecision: {
    color: colors.ink,
    fontSize: 12,
    fontWeight: '600',
    marginTop: 10,
  },
  ppSegRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 6,
  },
  ppSeg: {
    borderWidth: 1,
    borderColor: colors.inkHairline,
    backgroundColor: colors.surface,
    borderRadius: 10,
    paddingVertical: 11,
    paddingHorizontal: 14,
  },
  ppSegActive: {
    backgroundColor: colors.ink,
    borderColor: colors.ink,
  },
  ppSegText: {
    color: colors.navy,
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.8,
  },
  ppSegTextActive: {
    color: colors.surface,
  },
  ppHint: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 17,
    marginTop: 8,
  },
  ppQrCard: {
    backgroundColor: colors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.inkHairline,
    padding: 18,
    alignItems: 'center',
  },
  ppQrImage: {
    width: 216,
    height: 216,
    backgroundColor: '#FFFFFF',
  },
  ppQrCaption: {
    color: colors.navy,
    fontSize: 12,
    lineHeight: 18,
    textAlign: 'center',
    marginTop: 14,
  },
  ppBubble: {
    backgroundColor: colors.cream,
    borderRadius: 14,
    borderLeftWidth: 3,
    borderLeftColor: colors.clay,
    padding: 16,
  },
  ppBubbleText: {
    color: colors.ink,
    fontSize: 13,
    lineHeight: 20,
  },
  ppBubbleLink: {
    color: colors.clay,
    fontSize: 13,
    fontWeight: '700',
    marginTop: 10,
  },
  ppActionRow: {
    marginTop: 14,
  },
  ppGrantRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.inkHairline,
    padding: 13,
    marginBottom: 8,
  },
  ppGrantBody: {
    flex: 1,
    marginRight: 8,
  },
  ppGrantTitle: {
    color: colors.ink,
    fontSize: 13,
    fontWeight: '700',
  },
  ppGrantMeta: {
    color: colors.muted,
    fontSize: 11,
    marginTop: 3,
  },
  ppRevoke: {
    borderWidth: 1,
    borderColor: colors.inkHairline,
    borderRadius: 8,
    paddingVertical: 7,
    paddingHorizontal: 10,
  },
  ppRevokeText: {
    color: colors.navy,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1,
  },

});

export default App;
