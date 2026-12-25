import React, { ReactNode, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  SafeAreaProvider,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';

type Screen =
  | 'setup'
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
  | 'withdraw-amount'
  | 'withdraw-review'
  | 'withdraw-confirm'
  | 'withdraw-receipt'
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
  | 'escrow-review'
  | 'escrow-active'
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

type Tab = 'home' | 'send' | 'withdraw' | 'bills' | 'more';

type Transaction = {
  id: string;
  title: string;
  detail: string;
  amount: number;
  kind: 'sent' | 'received' | 'bill' | 'withdrawal';
  status: string;
  date: string;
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
};

const initialTransactions: Transaction[] = [
  {
    id: 'TX-28491',
    title: 'TANESCO - LUKU',
    detail: 'Electricity bill',
    amount: 20000,
    kind: 'bill',
    status: 'Completed',
    date: 'Today, 9:24 AM',
  },
  {
    id: 'TX-28487',
    title: 'Asha Mushi',
    detail: 'Bank transfer',
    amount: 75000,
    kind: 'sent',
    status: 'Completed',
    date: 'Today, 8:16 AM',
  },
  {
    id: 'TX-28452',
    title: 'Wallet withdrawal',
    detail: 'NMB Bank',
    amount: 80000,
    kind: 'withdrawal',
    status: 'Processing',
    date: 'Yesterday, 4:40 PM',
  },
  {
    id: 'TX-28396',
    title: 'Payment from Juma',
    detail: 'Wallet transfer',
    amount: 125000,
    kind: 'received',
    status: 'Completed',
    date: 'Yesterday, 11:02 AM',
  },
];

function App() {
  return (
    <SafeAreaProvider>
      <StatusBar barStyle="dark-content" />
      <AppContent />
    </SafeAreaProvider>
  );
}

function AppContent() {
  const insets = useSafeAreaInsets();
  const [screen, setScreen] = useState<Screen>('setup');
  const [identityEntryScreen, setIdentityEntryScreen] = useState<Screen>('verify');
  const [code, setCode] = useState(['', '', '', '', '', '']);
  const [codeMessage, setCodeMessage] = useState('');
  const [email, setEmail] = useState('neema@example.com');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('Neema Joseph');
  const [phoneNumber, setPhoneNumber] = useState('0754 000 111');
  const [nationalId, setNationalId] = useState('');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [identityDocumentUploaded, setIdentityDocumentUploaded] = useState(false);
  const [showBalance, setShowBalance] = useState(true);
  const [balance, setBalance] = useState(482500);
  const [transactions, setTransactions] = useState(initialTransactions);
  const [selectedTransaction, setSelectedTransaction] =
    useState<Transaction>(initialTransactions[0]);
  const [transferRecipient, setTransferRecipient] = useState('Asha Mushi');
  const [transferBank, setTransferBank] = useState('NMB Bank');
  const [transferAccount, setTransferAccount] = useState('0123 4567 890');
  const [transferAmount, setTransferAmount] = useState('75000');
  const [withdrawAmount, setWithdrawAmount] = useState('80000');
  const [withdrawDestination, setWithdrawDestination] = useState('NMB Bank');
  const [withdrawAccount, setWithdrawAccount] = useState('0123 4567 890');
  const [billProvider, setBillProvider] = useState('TANESCO - Electricity (LUKU)');
  const [billReference, setBillReference] = useState('0420 6812');
  const [billAmount, setBillAmount] = useState('20000');
  const [controlNumber, setControlNumber] = useState('');
  const [billOrigin, setBillOrigin] = useState<'bills' | 'government'>('bills');
  const [transactionFilter, setTransactionFilter] = useState('All');
  const [notificationRead, setNotificationRead] = useState(false);
  const [biometricsEnabled, setBiometricsEnabled] = useState(true);
  const [newPin, setNewPin] = useState('');
  const [selectedLanguage, setSelectedLanguage] = useState('English');
  const [escrowName, setEscrowName] = useState('Laptop purchase');
  const [escrowCounterparty, setEscrowCounterparty] = useState('Amina Juma');
  const [escrowAmount, setEscrowAmount] = useState('620000');
  const [escrowTerms, setEscrowTerms] = useState(
    'Release payment after the item has been received and inspected.',
  );
  const [escrowStatus, setEscrowStatus] = useState('Awaiting delivery');

  const goBack = () => {
    const previous: Partial<Record<Screen, Screen>> = {
      verify: 'setup',
      identity: 'verify',
      'identity-review': 'identity',
      login: 'setup',
      recover: 'login',
      'code-sent': 'recover',
      'send-recipient': 'home',
      'send-amount': 'send-recipient',
      'send-review': 'send-amount',
      'send-confirm': 'send-review',
      'send-receipt': 'home',
      'withdraw-amount': 'home',
      'withdraw-review': 'withdraw-amount',
      'withdraw-confirm': 'withdraw-review',
      'withdraw-receipt': 'home',
      'bill-details': 'bills',
      'bill-review': billOrigin === 'government' ? 'government' : 'bill-details',
      'bill-confirm': 'bill-review',
      'bill-receipt': billOrigin === 'government' ? 'government' : 'bills',
      government: 'bills',
      transactions: 'home',
      'transaction-detail': 'transactions',
      more: 'home',
      escrow: 'more',
      'escrow-create': 'escrow',
      'escrow-review': 'escrow-create',
      'escrow-active': 'escrow',
      security: 'more',
      'security-pin': 'security',
      'trusted-devices': 'security',
      notifications: 'home',
      profile: 'more',
      'personal-info': 'profile',
      wallet: 'profile',
      preferences: 'profile',
      language: 'preferences',
      terms: 'profile',
      help: 'profile',
    };
    setScreen(previous[screen] ?? 'home');
  };

  const addTransaction = (
    title: string,
    detail: string,
    amount: string,
    kind: Transaction['kind'],
    receiptScreen: Screen,
  ) => {
    const item: Transaction = {
      id: `TX-${Date.now().toString().slice(-6)}`,
      title,
      detail,
      amount: Number(amount.replace(/\D/g, '')) || 0,
      kind,
      status: 'Completed',
      date: 'Just now',
    };
    setTransactions(current => [item, ...current]);
    if (kind === 'sent' || kind === 'bill' || kind === 'withdrawal') {
      setBalance(current => Math.max(0, current - item.amount));
    }
    setSelectedTransaction(item);
    setScreen(receiptScreen);
  };

  const amountText = (value: string) =>
    Number(value.replace(/\D/g, '') || '0').toLocaleString('en-US');

  const chooseTab = (tab: Tab) => {
    const routes: Record<Tab, Screen> = {
      home: 'home',
      send: 'send-recipient',
      withdraw: 'withdraw-amount',
      bills: 'bills',
      more: 'more',
    };
    setScreen(routes[tab]);
  };

  const currentTab: Tab | null =
    screen === 'home'
      ? 'home'
      : screen.startsWith('send-')
        ? 'send'
        : screen.startsWith('withdraw-')
          ? 'withdraw'
          : screen.startsWith('bill-') || screen === 'bills'
            ? 'bills'
            : screen === 'more'
              ? 'more'
              : screen === 'transactions'
                ? 'more'
              : null;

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

  let content: ReactNode;

  if (screen === 'setup') {
    content = page(
      'ACCOUNT SETUP',
      <>
        <View style={styles.setupActions}>
          <PrimaryButton title="Verify email" onPress={() => setScreen('verify')} />
          <LinkButton title="Go to login" onPress={() => setScreen('login')} />
        </View>
      </>,
      { onBack: () => setScreen('login') },
    );
  } else if (screen === 'verify') {
    content = page(
      'ACCOUNT SETUP',
      <>
        <View style={styles.lockBadge}>
          <Text style={styles.badgeGlyph}>▣</Text>
        </View>
        <Text style={styles.pageTitle}>Verify your email</Text>
        <Text style={styles.mutedText}>Check the inbox for {email}</Text>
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
              style={styles.codeInput}
              value={digit}
            />
          ))}
        </View>
        <InfoBanner
          title="Check your spam folder"
          message="If the message hasn't arrived, check your spam folder or request a new code."
        />
        {codeMessage !== '' && (
          <Text
            accessibilityRole="alert"
            style={
              codeMessage.startsWith('Email verified')
                ? styles.successMessage
                : styles.errorMessage
            }>
            {codeMessage}
          </Text>
        )}
        <PrimaryButton
          title="Verify email"
          onPress={() => {
            if (code.every(Boolean)) {
              setCodeMessage('Email verified. Your account is ready.');
              setIdentityEntryScreen('verify');
              setScreen('identity');
            } else {
              setCodeMessage('Enter the 6-digit code to continue.');
            }
          }}
        />
        <LinkButton
          title="Request a new code"
          onPress={() => {
            setCode(['', '', '', '', '', '']);
            setCodeMessage('A new verification code has been sent.');
          }}
        />
      </>,
      { subtitle: 'EMAIL VERIFICATION', onBack: goBack },
    );
  } else if (screen === 'login') {
    content = page(
      'WELCOME BACK',
      <>
        <Text style={styles.pageTitle}>Log in to AirLipa</Text>
        <Text style={styles.mutedText}>Your money, made simple.</Text>
        <Field
          label="Email address"
          value={email}
          onChangeText={setEmail}
          placeholder="name@example.com"
          keyboardType="email-address"
          autoCapitalize="none"
        />
        <Field
          label="Password"
          value={password}
          onChangeText={setPassword}
          placeholder="Enter your password"
          secureTextEntry
        />
        <LinkButton title="Forgot password?" onPress={() => setScreen('recover')} />
        <PrimaryButton
          title="Log in"
          onPress={() => {
            setPassword('');
            setScreen('home');
          }}
        />
        <View style={styles.centeredText}>
          <Text style={styles.mutedText}>New to AirLipa? </Text>
          <LinkButton
            title="Create an account"
            onPress={() => {
              setIdentityEntryScreen('login');
              setScreen('identity');
            }}
          />
        </View>
      </>,
      { onBack: goBack },
    );
  } else if (screen === 'identity') {
    content = page(
      'ACCOUNT SETUP',
      <>
        <Text style={styles.pageTitle}>Verify your identity</Text>
        <Text style={styles.mutedText}>
          We need a few details to help keep your account and payments safe.
        </Text>
        <Field
          label="Full name as shown on your ID"
          value={fullName}
          onChangeText={setFullName}
          placeholder="Enter your full name"
        />
        <Field
          label="Date of birth"
          value={dateOfBirth}
          onChangeText={setDateOfBirth}
          placeholder="DD / MM / YYYY"
        />
        <Field
          label="National ID number"
          value={nationalId}
          onChangeText={setNationalId}
          placeholder="Enter your ID number"
        />
        <Field
          label="Phone number"
          value={phoneNumber}
          onChangeText={setPhoneNumber}
          placeholder="Enter your phone number"
          keyboardType="phone-pad"
        />
        <SecondaryButton
          title={identityDocumentUploaded ? 'Identity document added' : 'Upload identity document'}
          onPress={() => setIdentityDocumentUploaded(true)}
        />
        <InfoBanner
          title="Your information is secure"
          message="Your details are used to verify your identity and protect your account."
        />
        <PrimaryButton
          title="Submit for verification"
          onPress={() => setScreen('identity-review')}
        />
      </>,
      {
        subtitle: 'IDENTITY VERIFICATION',
        onBack: () => setScreen(identityEntryScreen),
      },
    );
  } else if (screen === 'identity-review') {
    content = page(
      'ACCOUNT SETUP',
      <>
        <View style={styles.lockBadge}>
          <Text style={styles.badgeGlyph}>◷</Text>
        </View>
        <Text style={styles.pageTitle}>Verification in review</Text>
        <Text style={styles.mutedText}>
          We've received your identity details. We'll notify you when the review is complete.
        </Text>
        <InfoBanner
          title="You're all set for now"
          message="You can log in and explore your AirLipa wallet while your details are being reviewed."
          tone="success"
        />
        <PrimaryButton title="Continue to login" onPress={() => setScreen('login')} />
      </>,
      { subtitle: 'IDENTITY VERIFICATION', onBack: goBack },
    );
  } else if (screen === 'recover') {
    content = page(
      'ACCOUNT RECOVERY',
      <>
        <View style={styles.lockBadge}>
          <Text style={styles.badgeGlyph}>?</Text>
        </View>
        <Text style={styles.pageTitle}>Recover your account</Text>
        <Text style={styles.mutedText}>
          Enter your email and we'll send you a recovery code.
        </Text>
        <Field
          label="Email address"
          value={email}
          onChangeText={setEmail}
          placeholder="name@example.com"
          keyboardType="email-address"
          autoCapitalize="none"
        />
        <PrimaryButton title="Send recovery code" onPress={() => setScreen('code-sent')} />
      </>,
      { onBack: goBack },
    );
  } else if (screen === 'code-sent') {
    content = page(
      'ACCOUNT RECOVERY',
      <>
        <SuccessMark />
        <Text style={styles.pageTitle}>Code sent again</Text>
        <Text style={styles.mutedText}>A recovery code was sent to {email}.</Text>
        <InfoBanner
          title="Check your inbox"
          message="If you don't see the message, check your spam folder."
          tone="success"
        />
        <PrimaryButton title="Back to login" onPress={() => setScreen('login')} />
      </>,
      { onBack: goBack },
    );
  } else if (screen === 'home') {
    content = page(
      'airlipa',
      <>
        <View style={styles.greetingRow}>
          <View>
            <Text style={styles.pageTitle}>Habari, Neema</Text>
            <Text style={styles.mutedText}>Welcome back to your wallet</Text>
          </View>
          <RoundButton
            label="Notifications"
            glyph="♧"
            onPress={() => setScreen('notifications')}
          />
        </View>
        <View style={styles.balanceCard}>
          <View style={styles.cardTopRow}>
            <Text style={styles.balanceLabel}>TOTAL WALLET BALANCE</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={showBalance ? 'Hide balance' : 'Show balance'}
              onPress={() => setShowBalance(value => !value)}>
              <Text style={styles.balanceEye}>{showBalance ? '◉' : '◎'}</Text>
            </Pressable>
          </View>
          <Text style={styles.balanceAmount}>
            {showBalance ? `TZS ${balance.toLocaleString('en-US')}` : 'TZS ••••••'}
          </Text>
          <Text style={styles.balanceCaption}>Available balance</Text>
        </View>
        <SectionHeading title="Quick actions" />
        <View style={styles.actionGrid}>
          <Shortcut glyph="↗" label="Send money" onPress={() => setScreen('send-recipient')} />
          <Shortcut glyph="↓" label="Withdraw" onPress={() => setScreen('withdraw-amount')} />
          <Shortcut glyph="▣" label="Pay bills" onPress={() => setScreen('bills')} />
          <Shortcut glyph="◇" label="Escrow" onPress={() => setScreen('escrow')} />
        </View>
        <SectionHeading
          title="Recent activity"
          action="See all"
          onAction={() => setScreen('transactions')}
        />
        {transactions.slice(0, 3).map(item => (
          <TransactionRow
            key={item.id}
            transaction={item}
            onPress={() => {
              setSelectedTransaction(item);
              setScreen('transaction-detail');
            }}
          />
        ))}
        <SectionHeading title="Explore AirLipa" />
        <FeatureRow
          glyph="◷"
          title="Transactions"
          detail="View your account activity"
          onPress={() => setScreen('transactions')}
        />
        <FeatureRow
          glyph="⚙"
          title="Your profile"
          detail="Personal details and preferences"
          onPress={() => setScreen('profile')}
        />
      </>,
      {
        subtitle: 'YOUR WALLET',
        trailing: (
          <BrandMark />
        ),
      },
    );
  } else if (screen === 'send-recipient') {
    content = page(
      'SEND MONEY',
      <>
        <StepLabel step="1" total="4" label="Recipient details" />
        <Text style={styles.pageTitle}>Bank destination</Text>
        <Text style={styles.mutedText}>Who would you like to send money to?</Text>
        <Field
          label="Recipient full name"
          value={transferRecipient}
          onChangeText={setTransferRecipient}
          placeholder="Enter recipient name"
        />
        <Field
          label="Bank"
          value={transferBank}
          onChangeText={setTransferBank}
          placeholder="Select a bank"
        />
        <Field
          label="Account number"
          value={transferAccount}
          onChangeText={setTransferAccount}
          placeholder="Enter account number"
          keyboardType="number-pad"
        />
        <InfoBanner
          title="Double-check the details"
          message="Make sure the recipient name and account number are correct before continuing."
        />
        <PrimaryButton title="Continue" onPress={() => setScreen('send-amount')} />
      </>,
      { subtitle: '1 / 4 · RECIPIENT', onBack: goBack },
    );
  } else if (screen === 'send-amount') {
    content = page(
      'SEND MONEY',
      <>
        <StepLabel step="2" total="4" label="Transfer amount" />
        <Text style={styles.pageTitle}>How much would you like to send?</Text>
        <AmountField value={transferAmount} onChangeText={setTransferAmount} />
        <SummaryLine label="Recipient" value={transferRecipient || 'Not set'} />
        <SummaryLine label="Transfer fee" value="TZS 500" />
        <SummaryLine label="Total" value={`TZS ${amountText(transferAmount)}`} strong />
        <InfoBanner
          title="Fast and secure"
          message="Your transfer will be sent securely to the bank account above."
        />
        <PrimaryButton title="Review transfer" onPress={() => setScreen('send-review')} />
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
          rows={[
            ['Recipient', transferRecipient],
            ['Bank', transferBank],
            ['Account number', transferAccount],
            ['Amount', `TZS ${amountText(transferAmount)}`],
            ['Transfer fee', 'TZS 500'],
            ['Total', `TZS ${amountText(transferAmount)}`],
          ]}
        />
        <InfoBanner
          title="Please review carefully"
          message="Transfers sent to the wrong account may not be reversible."
        />
        <PrimaryButton title="Continue to confirmation" onPress={() => setScreen('send-confirm')} />
      </>,
      { subtitle: '3 / 4 · REVIEW', onBack: goBack },
    );
  } else if (screen === 'send-confirm') {
    content = page(
      'SEND MONEY',
      <>
        <StepLabel step="4" total="4" label="Confirm transfer" />
        <View style={styles.lockBadge}>
          <Text style={styles.badgeGlyph}>▣</Text>
        </View>
        <Text style={styles.pageTitle}>Confirm transfer</Text>
        <Text style={styles.mutedText}>
          Enter your AirLipa PIN to send TZS {amountText(transferAmount)}.
        </Text>
        <Field
          label="AirLipa PIN"
          value={password}
          onChangeText={setPassword}
          placeholder="Enter your PIN"
          keyboardType="number-pad"
          secureTextEntry
        />
        <PrimaryButton
          title={`Send TZS ${amountText(transferAmount)}`}
          onPress={() =>
            addTransaction(
              transferRecipient,
              `${transferBank} · Bank transfer`,
              transferAmount,
              'sent',
              'send-receipt',
            )
          }
        />
      </>,
      { subtitle: '4 / 4 · CONFIRM', onBack: goBack },
    );
  } else if (screen === 'send-receipt') {
    content = transactionReceiptPage(
      page,
      selectedTransaction,
      'Transfer successful',
      () => setScreen('home'),
      () => setScreen('transactions'),
    );
  } else if (screen === 'withdraw-amount') {
    content = page(
      'WITHDRAWAL',
      <>
        <Text style={styles.pageTitle}>Withdrawal amount</Text>
        <Text style={styles.mutedText}>Choose where you'd like to receive your money.</Text>
        <AmountField value={withdrawAmount} onChangeText={setWithdrawAmount} />
        <Field
          label="Bank or mobile wallet"
          value={withdrawDestination}
          onChangeText={setWithdrawDestination}
        />
        <Field
          label="Account number"
          value={withdrawAccount}
          onChangeText={setWithdrawAccount}
          keyboardType="number-pad"
        />
        <InfoBanner
          title="Withdrawal fee"
          message="A fee of TZS 1,200 will be shown in your review before you confirm."
        />
        <PrimaryButton title="Continue to review" onPress={() => setScreen('withdraw-review')} />
      </>,
      { subtitle: '1 / 3 · AMOUNT', onBack: goBack },
    );
  } else if (screen === 'withdraw-review') {
    content = page(
      'WITHDRAWAL',
      <>
        <StepLabel step="2" total="3" label="Review withdrawal" />
        <Text style={styles.pageTitle}>Review withdrawal</Text>
        <SummaryCard
          rows={[
            ['Withdrawal amount', `TZS ${amountText(withdrawAmount)}`],
            ['Fee', 'TZS 1,200'],
            ['Destination', `${withdrawDestination} · ${withdrawAccount}`],
            ['Estimated arrival', 'Within a few minutes'],
          ]}
        />
        <PrimaryButton title="Review withdrawal" onPress={() => setScreen('withdraw-confirm')} />
      </>,
      { subtitle: '2 / 3 · REVIEW', onBack: goBack },
    );
  } else if (screen === 'withdraw-confirm') {
    content = page(
      'WITHDRAWAL',
      <>
        <View style={styles.lockBadge}>
          <Text style={styles.badgeGlyph}>▣</Text>
        </View>
        <Text style={styles.pageTitle}>Authorize withdrawal</Text>
        <Text style={styles.mutedText}>Enter your PIN to authorize this withdrawal.</Text>
        <Field
          label="AirLipa PIN"
          value={password}
          onChangeText={setPassword}
          placeholder="Enter your PIN"
          keyboardType="number-pad"
          secureTextEntry
        />
        <PrimaryButton
          title="Review withdrawal"
          onPress={() =>
            addTransaction(
              'Wallet withdrawal',
              withdrawDestination,
              withdrawAmount,
              'withdrawal',
              'withdraw-receipt',
            )
          }
        />
      </>,
      { subtitle: '3 / 3 · AUTHORIZE', onBack: goBack },
    );
  } else if (screen === 'withdraw-receipt') {
    content = transactionReceiptPage(
      page,
      selectedTransaction,
      'Withdrawal successful',
      () => setScreen('home'),
      () => setScreen('transactions'),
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
          title="Pay a government control number"
          message="Enter a control number to find and pay a government invoice."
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
          title="Flexible amount"
          message="The amount is checked against the provider before you review and pay."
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
            ['Customer', 'Neema Joseph'],
            ['Amount', `TZS ${amountText(billAmount)}`],
            ['Payment fee', 'TZS 500'],
            ['Total', `TZS ${amountText(billAmount)}`],
          ]}
        />
        <InfoBanner
          title="Check your bill details"
          message="Confirm the name and amount before authorizing this payment."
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
          Enter your PIN to pay TZS {amountText(billAmount)}.
        </Text>
        <Field
          label="AirLipa PIN"
          value={password}
          onChangeText={setPassword}
          placeholder="Enter your PIN"
          keyboardType="number-pad"
          secureTextEntry
        />
        <PrimaryButton
          title="Pay bill"
          onPress={() =>
            addTransaction(
              billProvider,
              billReference,
              billAmount,
              'bill',
              'bill-receipt',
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
        ? 'Government payment receipt'
        : 'Bill payment receipt',
      () => setScreen('bills'),
      () => setScreen('transactions'),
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
          title="Secure payment"
          message="We'll retrieve the bill details before asking you to authorize payment."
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
    const filters = ['All', 'Completed', 'Processing'];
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
          filtered.map(item => (
            <TransactionRow
              key={item.id}
              transaction={item}
              onPress={() => {
                setSelectedTransaction(item);
                setScreen('transaction-detail');
              }}
            />
          ))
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
            {selectedTransaction.kind === 'received' ? '+' : '-'} TZS{' '}
            {selectedTransaction.amount.toLocaleString('en-US')}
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
          detail="Protected payments for purchases"
          onPress={() => setScreen('escrow')}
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
    content = page(
      'ESCROW',
      <>
        <Text style={styles.pageTitle}>Protected payments</Text>
        <Text style={styles.mutedText}>
          Keep funds secure until you and the other party agree the terms are met.
        </Text>
        <PrimaryButton title="Create an escrow" onPress={() => setScreen('escrow-create')} />
        <SectionHeading title="Your escrows" />
        <View style={styles.listCard}>
          <FeatureRow
            glyph="◇"
            title={escrowName}
            detail={`${escrowCounterparty} · TZS ${amountText(escrowAmount)}`}
            onPress={() => setScreen('escrow-active')}
          />
          <StatusBadge status={escrowStatus} />
        </View>
        <InfoBanner
          title="Funds stay protected"
          message="AirLipa holds the payment until the agreed release conditions are met."
        />
      </>,
      { onBack: goBack },
    );
  } else if (screen === 'escrow-create') {
    content = page(
      'CREATE ESCROW',
      <>
        <Text style={styles.pageTitle}>Set up a protected payment</Text>
        <Field
          label="What are you paying for?"
          value={escrowName}
          onChangeText={setEscrowName}
          placeholder="e.g. Laptop purchase"
        />
        <Field
          label="Seller or recipient"
          value={escrowCounterparty}
          onChangeText={setEscrowCounterparty}
          placeholder="Enter their name"
        />
        <AmountField value={escrowAmount} onChangeText={setEscrowAmount} />
        <Field
          label="Release terms"
          value={escrowTerms}
          onChangeText={setEscrowTerms}
          placeholder="Describe when funds should be released"
          multiline
        />
        <PrimaryButton title="Review escrow" onPress={() => setScreen('escrow-review')} />
      </>,
      { onBack: goBack },
    );
  } else if (screen === 'escrow-review') {
    content = page(
      'REVIEW ESCROW',
      <>
        <Text style={styles.pageTitle}>Review escrow terms</Text>
        <SummaryCard
          rows={[
            ['Payment for', escrowName],
            ['Recipient', escrowCounterparty],
            ['Amount', `TZS ${amountText(escrowAmount)}`],
            ['Release terms', escrowTerms],
          ]}
        />
        <PrimaryButton
          title="Create escrow"
          onPress={() => {
            setEscrowStatus('Awaiting delivery');
            setScreen('escrow-active');
          }}
        />
      </>,
      { onBack: goBack },
    );
  } else if (screen === 'escrow-active') {
    content = page(
      'ESCROW DETAILS',
      <>
        <View style={styles.escrowIcon}>
          <Text style={styles.badgeGlyph}>◇</Text>
        </View>
        <Text style={styles.pageTitle}>{escrowName}</Text>
        <Text style={styles.mutedText}>With {escrowCounterparty}</Text>
        <Text style={styles.amountLarge}>TZS {amountText(escrowAmount)}</Text>
        <StatusBadge status={escrowStatus} />
        <SectionHeading title="Release terms" />
        <Text style={styles.bodyText}>{escrowTerms}</Text>
        <InfoBanner
          title="Your funds are protected"
          message="Release funds when the agreed conditions have been met."
        />
        <PrimaryButton
          title="Release funds"
          onPress={() => {
            setEscrowStatus('Funds released');
            setScreen('escrow');
          }}
        />
        <LinkButton
          title="Request a refund"
          onPress={() => {
            setEscrowStatus('Refund requested');
            setScreen('escrow');
          }}
        />
      </>,
      { onBack: goBack },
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
            <Text style={styles.mutedText}>Stay up to date with your wallet.</Text>
          </View>
          <LinkButton
            title="Mark all read"
            onPress={() => setNotificationRead(true)}
          />
        </View>
        {notificationRead ? (
          <EmptyState
            title="You're all caught up"
            message="New payment updates and account messages will appear here."
          />
        ) : (
          <>
            <NotificationRow
              title="Payment successful"
              detail="Your TANESCO bill payment was completed."
              time="Today · 9:24 AM"
              glyph="✓"
            />
            <NotificationRow
              title="Transfer sent"
              detail="Your transfer to Asha Mushi is on its way."
              time="Today · 8:16 AM"
              glyph="↗"
            />
            <NotificationRow
              title="Welcome to AirLipa"
              detail="Your wallet is ready. Make your first payment today."
              time="Yesterday · 10:30 AM"
              glyph="✦"
            />
          </>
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
        <SecondaryButton title="Log out" onPress={() => setScreen('login')} />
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
          title="Verified account"
          message="Contact support if you need to change your verified phone number."
          tone="success"
        />
        <PrimaryButton title="Save changes" onPress={() => setScreen('profile')} />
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
        <FeatureRow glyph="A" title="Asha Mushi" detail="NMB Bank · 0123 4567 890" onPress={() => setScreen('send-recipient')} />
        <FeatureRow glyph="J" title="Juma Ally" detail="M-Pesa · 0754 000 111" onPress={() => setScreen('send-recipient')} />
        <SecondaryButton title="Add a beneficiary" onPress={() => setScreen('send-recipient')} />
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
        <FeatureRow glyph="▣" title="Wallet and withdrawals" detail="Balance, deposits and withdrawals" onPress={() => setScreen('wallet')} />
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

  const hasBottomTabs = ['home', 'transactions', 'bills', 'more'].includes(screen);

  return (
    <View style={[styles.app, { paddingTop: insets.top }]}>
      {content}
      {hasBottomTabs && currentTab !== null && (
        <BottomTabs
          active={currentTab}
          bottomInset={insets.bottom}
          onSelect={chooseTab}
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

function PrimaryButton({ title, onPress }: { title: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      onPress={onPress}
      style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}>
      <Text style={styles.primaryButtonText}>{title}</Text>
    </Pressable>
  );
}

function SecondaryButton({ title, onPress }: { title: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.secondaryButton, pressed && styles.pressed]}>
      <Text style={styles.secondaryButtonText}>{title}</Text>
    </Pressable>
  );
}

function LinkButton({ title, onPress }: { title: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      onPress={onPress}
      style={styles.linkButton}>
      <Text style={styles.linkText}>{title}</Text>
    </Pressable>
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

function AmountField({
  value,
  onChangeText,
}: {
  value: string;
  onChangeText: (value: string) => void;
}) {
  return (
    <View style={styles.amountField}>
      <Text style={styles.fieldLabel}>Amount</Text>
      <View style={styles.amountInputRow}>
        <Text style={styles.currencyMark}>TZS</Text>
        <TextInput
          accessibilityLabel="Amount in Tanzanian shillings"
          keyboardType="number-pad"
          onChangeText={inputValue => onChangeText(inputValue.replace(/\D/g, ''))}
          placeholder="0"
          placeholderTextColor={colors.muted}
          style={styles.amountInput}
          value={value}
        />
      </View>
      <Text style={styles.helperText}>Available balance: TZS 482,500</Text>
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

function SummaryLine({
  label,
  value,
  strong,
}: {
  label: string;
  value: string;
  strong?: boolean;
}) {
  return (
    <View style={[styles.summaryLine, strong && styles.summaryLineStrong]}>
      <Text style={[styles.summaryLabel, strong && styles.summaryStrong]}>{label}</Text>
      <Text style={[styles.summaryValue, strong && styles.summaryStrong]}>{value}</Text>
    </View>
  );
}

function SummaryCard({ rows }: { rows: Array<[string, string]> }) {
  return (
    <View style={styles.summaryCard}>
      {rows.map(([label, value], index) => (
        <SummaryLine
          key={`${label}-${index}`}
          label={label}
          value={value}
          strong={index === rows.length - 1}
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
  return (
    <Text style={styles.stepLabel}>
      {step} / {total} · {label.toUpperCase()}
    </Text>
  );
}

function Shortcut({
  glyph,
  label,
  onPress,
}: {
  glyph: string;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [styles.shortcut, pressed && styles.pressed]}>
      <View style={styles.shortcutIcon}>
        <Text style={styles.shortcutGlyph}>{glyph}</Text>
      </View>
      <Text style={styles.shortcutLabel}>{label}</Text>
    </Pressable>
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
  const contents = (
    <>
      <View style={styles.featureGlyphWrap}>
        <Text style={styles.featureGlyph}>{glyph}</Text>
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

function TransactionRow({
  transaction,
  onPress,
}: {
  transaction: Transaction;
  onPress: () => void;
}) {
  const received = transaction.kind === 'received';
  const glyph =
    transaction.kind === 'bill'
      ? '▣'
      : transaction.kind === 'withdrawal'
        ? '↓'
        : received
          ? '↙'
          : '↗';
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.transactionRow, pressed && styles.pressed]}>
      <View style={styles.transactionIcon}>
        <Text style={styles.featureGlyph}>{glyph}</Text>
      </View>
      <View style={styles.transactionCopy}>
        <Text style={styles.rowTitle}>{transaction.title}</Text>
        <Text style={styles.rowDetail}>{transaction.date}</Text>
      </View>
      <View style={styles.transactionAmount}>
        <Text style={[styles.transactionValue, received && styles.receivedValue]}>
          {received ? '+' : '-'}TZS {transaction.amount.toLocaleString('en-US')}
        </Text>
        <Text style={styles.rowDetail}>{transaction.status}</Text>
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
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={styles.roundButton}>
      <Text style={styles.roundButtonGlyph}>{glyph}</Text>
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

function NotificationRow({
  title,
  detail,
  time,
  glyph,
}: {
  title: string;
  detail: string;
  time: string;
  glyph: string;
}) {
  return (
    <View style={styles.notificationRow}>
      <View style={styles.notificationGlyph}>
        <Text style={styles.featureGlyph}>{glyph}</Text>
      </View>
      <View style={styles.featureCopy}>
        <Text style={styles.rowTitle}>{title}</Text>
        <Text style={styles.rowDetail}>{detail}</Text>
        <Text style={styles.helperText}>{time}</Text>
      </View>
    </View>
  );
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
  return (
    <View style={styles.successMark}>
      <Text style={styles.successGlyph}>✓</Text>
    </View>
  );
}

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
) {
  return page(
    'PAYMENT RECEIPT',
    <>
      <View style={styles.receiptHero}>
        <SuccessMark />
        <Text style={styles.receiptTitle}>{title}</Text>
        <Text style={styles.amountLarge}>
          TZS {transaction.amount.toLocaleString('en-US')}
        </Text>
        <Text style={styles.mutedText}>{transaction.title}</Text>
      </View>
      <SummaryCard
        rows={[
          ['Status', transaction.status],
          ['Description', transaction.detail],
          ['Reference', transaction.id],
          ['Date', transaction.date],
        ]}
      />
      <PrimaryButton title="Back to home" onPress={onHome} />
      <LinkButton title="View transactions" onPress={onActivity} />
    </>,
    { subtitle: 'PAYMENT COMPLETE', onBack: onHome },
  );
}

function BottomTabs({
  active,
  bottomInset,
  onSelect,
}: {
  active: Tab;
  bottomInset: number;
  onSelect: (tab: Tab) => void;
}) {
  const tabs: Array<[Tab, string, string]> = [
    ['home', '⌂', 'Home'],
    ['send', '↗', 'Send'],
    ['withdraw', '↓', 'Withdraw'],
    ['bills', '▣', 'Bills'],
    ['more', '•••', 'More'],
  ];
  return (
    <View style={[styles.bottomTabs, { paddingBottom: Math.max(bottomInset, 8) }]}>
      {tabs.map(([tab, glyph, label]) => (
        <Pressable
          key={tab}
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityState={{ selected: active === tab }}
          onPress={() => onSelect(tab)}
          style={styles.tab}>
          <Text style={[styles.tabGlyph, active === tab && styles.tabActive]}>{glyph}</Text>
          <Text style={[styles.tabLabel, active === tab && styles.tabActive]}>
            {label}
          </Text>
        </Pressable>
      ))}
    </View>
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
  setupActions: {
    paddingTop: 8,
    gap: 12,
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
    borderRadius: 12,
    padding: 14,
    marginBottom: 18,
  },
  amountInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: 1,
    borderColor: colors.border,
    paddingBottom: 6,
  },
  currencyMark: {
    color: colors.muted,
    fontSize: 15,
    fontWeight: '600',
    marginRight: 10,
  },
  amountInput: {
    flex: 1,
    color: colors.navy,
    fontSize: 25,
    fontWeight: '700',
    paddingVertical: 3,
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
  codeInput: {
    flex: 1,
    height: 48,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    color: colors.navy,
    fontSize: 18,
    fontWeight: '700',
    textAlign: 'center',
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
  centeredText: {
    alignItems: 'center',
    marginTop: 10,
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
  balanceCard: {
    borderRadius: 16,
    backgroundColor: colors.blue,
    padding: 18,
    marginBottom: 22,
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
  shortcut: {
    width: '48%',
    minHeight: 92,
    backgroundColor: colors.surface,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 12,
    justifyContent: 'center',
  },
  shortcutIcon: {
    width: 34,
    height: 34,
    borderRadius: 12,
    backgroundColor: colors.blueSoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  shortcutGlyph: {
    color: colors.blue,
    fontSize: 19,
    fontWeight: '700',
  },
  shortcutLabel: {
    color: colors.navy,
    fontSize: 12,
    fontWeight: '600',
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
  transactionRow: {
    minHeight: 66,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
    paddingVertical: 9,
  },
  transactionIcon: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: colors.blueSoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  transactionCopy: {
    flex: 1,
  },
  transactionAmount: {
    alignItems: 'flex-end',
    marginLeft: 6,
  },
  transactionValue: {
    color: colors.navy,
    fontSize: 11,
    fontWeight: '700',
  },
  receivedValue: {
    color: colors.green,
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
    paddingVertical: 18,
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
  bottomTabs: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
    paddingTop: 8,
  },
  tab: {
    minWidth: 54,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 3,
  },
  tabGlyph: {
    color: colors.muted,
    fontSize: 19,
    fontWeight: '600',
    marginBottom: 2,
  },
  tabLabel: {
    color: colors.muted,
    fontSize: 9,
    fontWeight: '500',
  },
  tabActive: {
    color: colors.blue,
    fontWeight: '700',
  },
});

export default App;
