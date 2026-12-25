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
