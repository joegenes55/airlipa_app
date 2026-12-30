# Integrating the AirLipa API

`API.md` describes around forty routes. This file says, for each of them, whether the app calls it
yet — and where the code lives, so the next piece is a decision rather than an excavation.

The client is `src/api/`, one module per part of the document. Nothing in `App.tsx` builds a URL,
sets a header or parses an error by hand; it calls a named function and gets either a typed document
or an `ApiError`.

## Base URL

One constant, `API_BASE_URL` in `src/api/client.ts`:

| Running on | Address |
| --- | --- |
| Android emulator | `http://10.0.2.2:8000/api` (the host as the emulator sees it) |
| iOS simulator | `http://127.0.0.1:8000/api` |
| Physical phone | the computer's LAN IP, e.g. `http://192.168.1.20:8000/api` — edit the constant and restart Metro |

The bearer token lives in component state, not on disk, so closing the app signs you out. That is
deliberate for a sandbox build: a token in `AsyncStorage` on a shared test phone outlives the person
who put it there.

## The two rules that make the client worth having

**A rejection keeps its code.** `ApiError` carries `status`, `code`, `errors` and `message`, and two
helpers read them: `isApiCode(error, 'STALE_VERSION')` for branching and `apiMessage(error, fallback)`
for the sentence to show. The message resolution itself is documented in `client.ts`: a coded
rejection (`STALE_VERSION`, `INSUFFICIENT_FUNDS`) uses the server's sentence, because its `errors`
entry is machinery about a field; a bare Laravel 422 uses the *first field error*, because
"The given data was invalid." tells a person nothing.

**Commands carry the version they were rendered from.** Every protected-payment command takes
`expected_version`. A screen sends the `version` it last drew, so a stale screen gets
`409 STALE_VERSION` instead of acting on a state nobody saw.

## Status of every route

Legend: **wired** — a screen calls it; **client ready** — the function exists and is tested, no
screen calls it yet; **next** — the screen it belongs to still runs local prototype logic.

### Account

| Route | Status | Where |
| --- | --- | --- |
| `POST /register` | wired | Register screen. Returns a message and no token, as documented; a deployment that also returns a session is honoured via `sessionFromRegister()` |
| `POST /login` | wired | Login screen, sends `device_name` + `platform` |
| `GET /dashboard` | wired | Applied on register/login |
| `POST /logout` | wired | Profile → Log out; also revokes the session borrowed by the identity run |
| `PUT /profile` | wired | Personal information |
| `POST /verification/email/verify` | wired | Verification screen; on success the app signs in with the password just chosen so the identity step has a session |
| `POST /verification/email/resend` | client ready | The verify screen has no "send it again" yet |
| `POST /password/forgot`, `POST /password/reset` | client ready | Recovery screen still simulates the code |

### Identity

| Route | Status | Where |
| --- | --- | --- |
| `POST /identity` | wired | Identity screen. `DD / MM / YYYY` is converted to ISO at the edge; the national ID goes out bare and never comes back |
| `GET /identity` | client ready | Needed once identity is reachable from Account, so a returning user sees their status instead of the form |
| `PUT /identity/{user}/review` | client ready | Operations only; there is no ops UI in this app |

### Notifications

| Route | Status | Where |
| --- | --- | --- |
| `GET /notifications` | wired | The bell, re-fetched every time the screen opens |
| `POST /notifications/{id}/read` | wired | Tapping an unread row |
| `POST /notifications/read-all` | wired | "Mark all read" |

### Preferences, security, beneficiaries

| Route | Status | Where |
| --- | --- | --- |
| `GET` / `PUT /preferences` | client ready | Language and notification preferences are local state |
| `GET /security` | client ready | The security screen reads local state |
| `PUT /security/pin`, `POST /security/pin/verify` | client ready | PIN is captured locally |
| `PUT /security/biometrics` | client ready | Toggle is local |
| `GET /security/devices`, `DELETE /security/devices/{device}` | client ready | Trusted devices are three invented rows |
| `GET` / `POST /beneficiaries`, `DELETE /beneficiaries/{id}` | client ready | The send flow's saved recipient is a constant |

### Catalog, fees, support

| Route | Status | Where |
| --- | --- | --- |
| `GET /catalog` | client ready | `DEPOSIT_PROVIDERS`, `TRANSFER_BANKS` and the bill list are constants in `App.tsx` |
| `GET /fees/quote` | client ready | The transfer fee is computed locally (1% clamped 50–1,200, flat 500 for banks) — the same rules, but the phone's copy |
| `GET` / `POST /support/messages` | client ready | Help has no send yet |

### Wallet

| Route | Status | Where |
| --- | --- | --- |
| `POST /wallet/deposits`, `/transfers`, `/bills` | wired | Add money, Send, Bill payments |
| `GET /transactions` | client ready | History filters the dashboard's list in memory; `kind` / `category` / `q` / `limit` are in the client |
| `GET /transactions/{id}` | client ready | Detail screen reads the row it already had |

### Protected payments

| Route | Status | Where |
| --- | --- | --- |
| all of `/protected-payments…` | client ready | **The escrow screens still run the local engine in `src/protectedPayment/`** |

This is the one integration that is a project rather than a wiring. The API owns a 13-state machine
with per-caller `actions` flags and a six-step `timeline`; the local engine owns a different
aggregate with its own transition table. Swapping them touches create, share, fund, dispatch,
deliver, release, decline, cancel and both dispute paths — and it has to keep the payload rules in
`src/protectedPayment/share.ts` intact, because those are what stop the word "escrow" leaving the
device.

## What is next, in order

1. **Protected payments against the API.** Create → list → show, then the command buttons driven by
   `actions`, with `expected_version` sent on every command and `STALE_VERSION` handled by re-reading
   the agreement. The invoice-shaped screens stay; only their data source changes.
2. **Security and preferences.** Small screens, one call each, and they remove three sets of invented
   rows (devices, PIN state, notification opt-ins).
3. **Catalog and fee quote.** Replaces the constants, so a bank the server retires stops being
   offered, and the fee a review screen shows is the fee the server will charge.
4. **Saved beneficiaries, support, transaction filters.** Fills in the screens that are already
   shaped correctly but read local data.

## Testing

`__tests__/api.test.ts` covers the client on its own: paths, methods, query building (empty values
are dropped, not sent as `?kind=`), the two ways a rejection becomes a message, `STALE_VERSION`
surviving, `email_not_verified` being told apart from a bad password, a 401 becoming
"your session has ended", an unreachable server, and a body that is not JSON.

`__tests__/App.test.tsx` covers the wired screens through `fetch`, so the assertions are about what
the app sent: the verification code and the sign-in that follows it, the identity document with its
ISO date, an unverified sign-in landing on the code screen rather than being called a wrong password,
the bell's rows and read state, and the identity run revoking the session it borrowed.

Fixtures are relative to the clock (`hoursAgo(...)`, `new Date().toISOString()`), because a seed
pinned to a calendar date starts failing the day the dashboard stops calling it "Today".
