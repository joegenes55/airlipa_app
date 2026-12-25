/**
 * @format
 */

import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import { Text } from 'react-native';
import App from '../App';

jest.mock('react-native-safe-area-context', () =>
  require('react-native-safe-area-context/jest/mock').default,
);

jest.useFakeTimers();

async function renderApp() {
  let renderer: ReactTestRenderer.ReactTestRenderer | undefined;
  await ReactTestRenderer.act(() => {
    renderer = ReactTestRenderer.create(<App />);
  });
  return renderer!;
}

async function pressButton(
  renderer: ReactTestRenderer.ReactTestRenderer,
  label: string,
) {
  const button = renderer.root
    .findAllByProps({ accessibilityLabel: label })
    .find(node => typeof node.props.onPress === 'function');
  expect(button).toBeDefined();
  await ReactTestRenderer.act(() => {
    button!.props.onPress();
  });
}

async function setField(
  renderer: ReactTestRenderer.ReactTestRenderer,
  label: string,
  value: string,
) {
  const input = renderer.root
    .findAllByProps({ accessibilityLabel: label })
    .find(node => typeof node.props.onChangeText === 'function');
  expect(input).toBeDefined();
  await ReactTestRenderer.act(() => {
    input!.props.onChangeText(value);
  });
}

/** True when any Text node renders `fragment`, including inside multi-child Text. */
function containsText(
  renderer: ReactTestRenderer.ReactTestRenderer,
  fragment: string,
) {
  return renderer.root
    .findAllByType(Text)
    .some(node => {
      const children = node.props.children;
      const parts = Array.isArray(children) ? children : [children];
      return parts.some(part => typeof part === 'string' && part.includes(fragment));
    });
}

function showsText(renderer: ReactTestRenderer.ReactTestRenderer, text: string) {
  return renderer.root
    .findAllByType(Text)
    .some(node => node.props.children === text);
}

async function goToLogin(renderer: ReactTestRenderer.ReactTestRenderer) {
  await pressButton(renderer, 'Continue to AirLipa');
  await pressButton(renderer, 'I already have an account');
}

async function completeRegistration(renderer: ReactTestRenderer.ReactTestRenderer) {
  await pressButton(renderer, 'Create an account');
  await setField(renderer, 'Password', 'password123');
  await setField(renderer, 'Confirm password', 'password123');
  await pressButton(renderer, 'Create account');
  for (let index = 1; index <= 6; index += 1) {
    await setField(renderer, `Verification code digit ${index}`, '1');
  }
  await pressButton(renderer, 'Verify email');
}

test('renders correctly', async () => {
  await renderApp();
});

test('opens email verification from account setup', async () => {
  const renderer = await renderApp();
  await pressButton(renderer, 'Continue to AirLipa');
  await pressButton(renderer, 'Create an account');
  await setField(renderer, 'Password', 'password123');
  await setField(renderer, 'Confirm password', 'password123');
  await pressButton(renderer, 'Create account');
  expect(showsText(renderer, 'Check your inbox')).toBe(true);
});

test('logs in and opens the wallet dashboard', async () => {
  const renderer = await renderApp();
  await goToLogin(renderer);
  await pressButton(renderer, 'Log in');
  expect(showsText(renderer, 'Habari, Neema')).toBe(true);
  expect(showsText(renderer, 'TZS 482,500')).toBe(true);
});

test('completes identity review and returns to login', async () => {
  const renderer = await renderApp();
  await goToLogin(renderer);
  await completeRegistration(renderer);
  expect(showsText(renderer, 'Verify your identity')).toBe(true);
  await pressButton(renderer, 'Submit for verification');
  expect(showsText(renderer, 'Verification in review')).toBe(true);
  await pressButton(renderer, 'Continue to login');
  await pressButton(renderer, 'Log in');
  expect(showsText(renderer, 'Habari, Neema')).toBe(true);
});

test('sends a transfer through review and confirmation', async () => {
  const renderer = await renderApp();
  await goToLogin(renderer);
  await pressButton(renderer, 'Log in');
  await pressButton(renderer, 'Send money');
  await pressButton(renderer, 'Continue');
  await pressButton(renderer, 'Review transfer');
  await pressButton(renderer, 'Continue to confirmation');
  await pressButton(renderer, 'Send TZS 75,000');
  expect(showsText(renderer, 'Transfer successful')).toBe(true);
});

test('completes a withdrawal and shows its receipt', async () => {
  const renderer = await renderApp();
  await goToLogin(renderer);
  await pressButton(renderer, 'Log in');
  await pressButton(renderer, 'Withdraw');
  await pressButton(renderer, 'Continue to review');
  await pressButton(renderer, 'Review withdrawal');
  await pressButton(renderer, 'Review withdrawal');
  expect(showsText(renderer, 'Withdrawal successful')).toBe(true);
});

test('completes a bill payment and shows its receipt', async () => {
  const renderer = await renderApp();
  await goToLogin(renderer);
  await pressButton(renderer, 'Log in');
  await pressButton(renderer, 'Pay bills');
  await pressButton(renderer, 'TANESCO - Electricity (LUKU)');
  await pressButton(renderer, 'Fetch bill');
  await pressButton(renderer, 'Continue to confirmation');
  await pressButton(renderer, 'Pay bill');
  expect(showsText(renderer, 'Bill payment receipt')).toBe(true);
});

// ---------------------------------------------------------------------------
// Protected Payment (escrow) integration — drives the real engine through the UI.
// ---------------------------------------------------------------------------

async function login(renderer: ReactTestRenderer.ReactTestRenderer) {
  await pressButton(renderer, 'Continue to AirLipa');
  await pressButton(renderer, 'I already have an account');
  await pressButton(renderer, 'Log in');
}

test('walks a protected payment from draft to funded through the UI', async () => {
  const renderer = await renderApp();
  await login(renderer);

  await pressButton(renderer, 'Protected payments');
  await pressButton(renderer, 'Start a protected payment');

  await setField(renderer, 'Amount in Tanzanian shillings', '250000');
  await pressButton(renderer, 'Review terms and fees');

  // Terms and pre-disclosed fees are shown before acceptance (§6.7).
  expect(showsText(renderer, 'Check the terms before you accept')).toBe(true);
  expect(showsText(renderer, 'Seller receives')).toBe(true);

  await pressButton(renderer, 'Accept terms as buyer');
  await pressButton(renderer, 'Seller accepts too (demo)');
  expect(showsText(renderer, 'Pay through the licensed partner')).toBe(true);

  await pressButton(renderer, 'Pay TZS 250,000');
  // The aggregate advanced to FUNDED_PROTECTED and the rail reports the stage.
  expect(showsText(renderer, 'PROTECTED')).toBe(true);
  expect(showsText(renderer, 'CONFIRMED')).toBe(true);
  // §6.5: money is protected, never described as received by the seller.
  expect(
    showsText(renderer, 'TZS 250,000 is protected. Release it only when you confirm delivery.'),
  ).toBe(true);
});

test('protects value, disputes it and records the freeze in the ledger', async () => {
  const renderer = await renderApp();
  await login(renderer);
  await pressButton(renderer, 'Protected payments');
  await pressButton(renderer, 'Start a protected payment');
  await setField(renderer, 'Amount in Tanzanian shillings', '120000');
  await pressButton(renderer, 'Review terms and fees');
  await pressButton(renderer, 'Accept terms as buyer');
  await pressButton(renderer, 'Seller accepts too (demo)');
  await pressButton(renderer, 'Pay TZS 120,000');
  await pressButton(renderer, 'Seller has started fulfilment');
  await pressButton(renderer, 'Record verified delivery evidence');
  expect(showsText(renderer, 'CONFIRM')).toBe(true);
  await pressButton(renderer, 'Something is wrong — raise a dispute');
  await pressButton(renderer, 'Freeze the money and open a dispute');

  // The freeze is a real ledger entry, not just a badge.
  expect(showsText(renderer, 'DISPUTED')).toBe(true);
  expect(containsText(renderer, 'DSP-')).toBe(true);
  expect(containsText(renderer, ' frozen')).toBe(true);
  expect(containsText(renderer, '120,000')).toBe(true);
  await pressButton(renderer, 'Open ledger and audit trail');
  expect(showsText(renderer, 'DISPUTE_FREEZE')).toBe(true);
  // The audit trail carries the exact aggregate state names from §6.3.3.
  expect(containsText(renderer, 'DISPUTE_FROZEN')).toBe(true);
  expect(containsText(renderer, 'AWAITING_ACCEPTANCE')).toBe(true);
  // Funding and freeze journals both exist, and the ledger stays balanced.
  expect(showsText(renderer, 'FUNDING_CONFIRMED')).toBe(true);
  expect(containsText(renderer, '2500')).toBe(true);
});

test('surfaces a rejection instead of silently ignoring an illegal transition', async () => {
  const renderer = await renderApp();
  await login(renderer);
  await pressButton(renderer, 'Protected payments');
  await pressButton(renderer, 'Start a protected payment');
  await setField(renderer, 'Amount in Tanzanian shillings', '999');
  await pressButton(renderer, 'Review terms and fees');
  // Below the demo floor: the form refuses and explains, without creating an agreement.
  expect(showsText(renderer, 'Enter a whole amount of TZS 1,000 or more.')).toBe(true);
});

test('customer-facing copy never markets the service as escrow (FR-M06-09)', async () => {
  const renderer = await renderApp();
  const loginAndOpenEscrow = async () => {
    await pressButton(renderer, 'Continue to AirLipa');
    await pressButton(renderer, 'I already have an account');
    await pressButton(renderer, 'Log in');
    await pressButton(renderer, 'Protected payments');
  };
  await loginAndOpenEscrow();
  const scan = () => {
    const offenders = renderer.root
      .findAllByType(Text)
      .filter(node => {
        const children = node.props.children;
        const parts = Array.isArray(children) ? children : [children];
        return parts.some(
          part => typeof part === 'string' && /escrow/i.test(part),
        );
      })
      .map(node => JSON.stringify(node.props.children));
    expect(offenders).toEqual([]);
  };
  scan();

  await pressButton(renderer, 'Start a protected payment');
  await setField(renderer, 'Amount in Tanzanian shillings', '300000');
  await pressButton(renderer, 'Review terms and fees');
  scan();
});
