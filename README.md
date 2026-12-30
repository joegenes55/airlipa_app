This is a new [**React Native**](https://reactnative.dev) project, bootstrapped using [`@react-native-community/cli`](https://github.com/react-native-community/cli).

## AirLipa app prototype

The app includes onboarding and identity review, a wallet dashboard, bank transfers, withdrawals, bill and government payments, protected payments (conditional settlement) with agreement sharing over QR code, WhatsApp and SMS, transaction history, security, notifications, and profile settings. Account registration/login, wallet balance/history, and simulated transfers, top-ups, and bill payments use the Laravel sandbox API in `alipa-api`. Protected payments and other non-listed features remain local prototype flows.

> **Sandbox boundary:** wallet actions are database-backed simulations only. They do not contact mobile-money operators, banks, billers, or SMS providers, and must not be used to represent a real payment. The API rejects requests outside Laravel's `local` and `testing` environments.

### Start the sandbox API

From `alipa-api`, run the migrations and start Laravel:

```powershell
php artisan migrate
php artisan serve --host 0.0.0.0 --port 8000
```

The app uses `http://10.0.2.2:8000/api` from an Android emulator and
`http://127.0.0.1:8000/api` from an iOS simulator. Edit `src/api.ts` to use your computer's LAN IP
when testing on a physical phone. Create an account in the app; new sandbox wallets start at TZS 0.
Sandbox verification accepts any six digits and sends no SMS. See [alipa-api](./alipa-api/README.md)
for routes and local setup details. The bearer token stays in memory; reopening the app requires
logging in again.

> **Terminology — updated 2026-12-25, and the boundary matters.**
>
> - **In-app navigation says "Escrow"** — the dock action, the Escrow screen title, the
>   "Start an escrow payment" action and the More-screen entry. This lifts FR-M06-09's restriction
>   for navigation on product decision.
> - **Everything that leaves the device says "Protected Payment"** — shared contract text, QR
>   captions, WhatsApp/SMS templates, and the legal copy in Account → terms. FR-M06-09 is still
>   enforced there by code, not convention: `assertSharePayloadSafe()` in
>   `src/protectedPayment/share.ts` **throws** on any payload containing "escrow" (and on a payload
>   missing the NOTIF-04 not-proof-of-payment line). Gate G0 has not approved the legal and custody
>   structure, so a shared artifact must not read as an escrow arrangement.
> - Explanatory body copy ("your money is held by our licensed partner…") keeps describing the
>   mechanism rather than naming the product, so it is unaffected either way.
>
> The internal identifiers were always escrow-flavoured (`escrowId`, `screen === 'escrow'`) and stay
> that way — they match the §6.2 terms object in the architecture document. `__tests__/App.test.tsx`
> pins both halves of this split: navigation must offer "Escrow", and an outbound payload containing
> it must still be rejected. Do not "make the wording consistent" across that boundary.

> **Top-up sources are tiles, not text — added 2026-12-25.** Add money offers exactly four providers
> (Airtel Money, M-PESA, Mix by YAS, HaloPesa) as `DEPOSIT_PROVIDERS` in `App.tsx`; the free-text
> "Money from" and "Account or mobile number" fields it replaced are gone, because a closed set should
> not be typed. Each tile shows the operator's own mark from `assets/providers/` — those files are
> pre-cut to one plate size (trimmed, centred, rounded, ~60×45 pt at 3x) rather than the raw artwork,
> so **adding a provider means adding a plate**, not pointing at a downloaded logo. Two of the sources
> arrive as RGB renders of transparent PNGs, i.e. with a grey/white checkerboard baked in: key that out
> before saving the plate or it ships as a patterned background.
>
> Watch the interaction with **PD-02**: `assertSharePayloadSafe()` rejects institution names —
> `AIRTEL` and `HALOPESA` among them — in anything that leaves the device. A top-up is safe to name the
> provider on screen and in the local ledger row; a top-up *notification template* must not. Showing
> operator logos in the app is itself a brand use that partner agreements have to cover.

> **The API client is one module per resource — 2026-12-30.** `src/api.ts` was a single file with
> six functions and no error type; it is now `src/api/`, mirroring `API.md` (account, identity,
> notifications, preferences, security, beneficiaries, catalog, wallet, protected payments, support)
> with `client.ts` holding the only copy of the envelope. Nothing outside `src/api/` builds a URL or
> parses a rejection.
>
> Two rules came out of writing it. **A rejection keeps its code**: `ApiError` carries
> `status`, `code`, `errors` and a message, so a screen can branch on `STALE_VERSION` without
> unwrapping anything, and `email_not_verified` stops looking like a wrong password. **A coded
> rejection and a bare 422 say different things**: the first has a sentence written for the moment
> ("This agreement changed since you loaded it"), the second only has field errors, so the message
> resolution picks the field error there and the server's sentence here. That choice lives in
> `client.ts` with the reasoning next to it, because it is the sort of thing that gets "simplified"
> back into "The given data was invalid."
>
> Wired so far: register (no token, then sign in after the emailed code), login with `device_name`
> and `platform`, dashboard, logout, profile, email verification, the identity submission, and the
> whole notification bell. `docs/API-INTEGRATION.md` lists every remaining route, the screen it
> belongs to, and the order to take them in.

> **The dock is on every signed-in screen — changed 2026-12-28.** `QuickDock` (Add money · Escrow ·
> Send · All services) used to be drawn on Home only, which meant the app's one permanent piece of
> navigation vanished the moment a user opened anything — a bill screen, step 2 of a transfer, their own
> profile — leaving "Go back" as the only way out. `AppContent` now renders it on **every screen except
> the pre-auth run** listed in `DOCKLESS_SCREENS` (`splash`, `welcome`, `register`, `verify`, `identity`,
> `identity-review`, `login`, `recover`, `code-sent`): before sign-in there is no wallet to act on, and
> each of those screens already ends in its own single primary action.
>
> The bar marks the action that owns the current flow through `DOCK_SECTION` — the four deposit steps are
> "Add money", the five transfer steps are "Send", the whole protected-payment run is "Escrow" — and sets
> `accessibilityState={{ selected }}` on the chip, so the cue is not colour-only. Screens that belong to
> no flow (history, profile, settings, bill payments) draw the bar with nothing selected rather than
> guessing. A chip whose screen is already open does nothing; because every flow keeps its state in
> `AppContent` rather than inside the screen, tapping a chip by accident and coming back returns what the
> user had typed. `__tests__/App.test.tsx` parses the `Screen` union out of `App.tsx` and fails if any
> screen is neither docked nor named in `DOCKLESS_SCREENS`, so a new screen is a decision, not an
> omission.

> **Escrow is a product now, not a demo console — changed 2026-12-28.** The detail screen used to
> offer buttons for whoever was holding the ball: "Seller accepts too (demo)", "Seller has started
> fulfilment", "Record verified delivery evidence", "Assign an independent analyst", "Send payout
> instructions", "Certify against the custody statement", "Settle and close the agreement", and a
> "Simulate a provider timeout (UNKNOWN)" control. All of that is gone. What is left on a buyer's
> screen is the buyer's own work — accept the terms, pay, confirm delivery and release, raise or
> withdraw a dispute, share the agreement — and `PpWaitingNotice` says who is acting instead of
> pretending the customer is operations staff.
>
> - **The counterparty acts from the link they were sent.** `ShareScope` gained `VIEW_AND_FULFIL`
>   ("Can accept + update"), which is what the share sheet now defaults to when the buyer sends an
>   agreement to the seller. On that link the seller accepts the same terms version, marks the order
>   dispatched, adds a courier reference so delivery can be recorded, or declines and triggers the
>   refund. `openSharedAgreement()` exposes `counterpartyParty`, `canAccept` and `canFulfil`, and the
>   engine still authorises every one of those commands against the bound party — the grant only
>   decides which buttons are drawn. A read-only or accept-only link cannot dispatch anything.
> - **The payout completes itself.** When the buyer confirms delivery, `completePayout()` queues the
>   legs, takes the provider results, matches the custody statement and settles — the same commands
>   with the same roles the old buttons issued one at a time, because in a deployment that is a
>   backend job rather than four taps. A failure stops the chain and is shown; the screen never
>   reports a payout that did not happen.
> - **The ledger is not a customer screen.** "Open ledger and audit trail", the whole
>   `'escrow-ledger'` screen and the `PpLedger` component are deleted, and the copy that told
>   customers the ledger was authoritative now says "our records". `FinancialLedger` itself is
>   untouched — it is where the engine's invariants live — it simply has no user interface.
> - **Rejections are written for people.** `runPp()` passes engine messages through `customerCopy()`,
>   which strips the architecture-document citations (`(§6.3.4 T11)`, `(UC-007)`, …) that belong in
>   the log and not on a phone. Dispute reasons are chips with customer labels mapped onto the
>   `reasonCode` values the engine stores, instead of a free-text field that could open a case with
>   "NOT_AS_DESCRIBED" as its description.
> - **Kept on purpose at the time:** the "Engine state dimensions", "Payables and legs" and
>   reconciliation blocks, and the versioned fee/dispute policy lines. That call was reversed the same
>   day — see the next note.

> **Escrow is six steps and one timeline — changed 2026-12-28 (later the same day).** The previous pass
> removed the demo controls but left the flow seven screens long and the detail screen still carried
> engine internals, which read as a confusing product even to the person who asked for it. Both are
> gone.
>
> The buyer's path is now **create → share → pay**, and everything after that is one screen:
>
> 1. **Create the contract** — item, seller, amount, release terms. This form is also the buyer's
>    signature, so there is no separate "accept the terms" screen. **`'escrow-terms'` and
>    `'escrow-review'` are deleted from the `Screen` union.**
> 2. **Share the link** — QR, WhatsApp or SMS, one button to create it, one to preview what the seller
>    sees. No TTL/scope/language chips, no template id, no segment counter, no recipient-number field.
> 3. **Pay** — one tap on the contract screen runs `markFundingInitiated` + `confirmFunding`. The fee is
>    shown as three lines (you pay / fee / seller receives) before the button, not on a review screen.
>
> The seller accepts, marks dispatch and records delivery from the same link, as before. When the buyer
> releases, `completePayout()` closes the agreement on its own.
>
> - **One timeline is the only progress indicator.** `EscrowTimeline` / `escrowSteps()` derive six plain
>   steps from the aggregate: *contract created → seller accepted → money in escrow → order on its way →
>   delivered → money released*. The current step is the only one with a sentence under it, so the
>   screen answers "where is this?" without a wall of state. `ESCROW_BADGE` maps the engine's states onto
>   the same plain language (`MONEY IN ESCROW`, `YOUR DECISION`, `COMPLETED`) for the badge and the list
>   rows, so `OUTCOME_COMMITTED` and `EXECUTION_PENDING` both read as "releasing".
> - **Removed from `PpDetail`:** the 8-stage `StateRail`, the money-position grid and conservation
>   footer, `DimensionGrid` ("Engine state dimensions"), payables and legs, the reconciliation case
>   banner, and the versioned policy block. `PpWaitingNotice` now appears only for the states a timeline
>   step cannot describe — a frozen case, a payout in flight, a provider result being verified.
> - **Nothing was simplified behind the screen.** Every engine command, guard, version check and audit
>   write is untouched: this changed what the customer is shown, not what the engine enforces. The
>   seller's link still authorises its own commands against the bound party.
> - **Tests follow the new path.** `openFundedDetail()` in `__tests__/App.test.tsx` drives create → link
>   → seller accepts from the preview → pay, and the assertions check the timeline and the plain
>   badges rather than engine state names. 206 tests pass; `tsc` and `eslint` are clean.

> **Actions say they are working — added 2026-12-28.** Pressing a button that does something used to
> leave the screen unchanged until the work finished, which for a payment is the worst second in the
> app: the user taps "Pay" and nothing acknowledges it. Every button that starts an action now draws a
> spinner beside its own unchanged label, disables itself, and reports `accessibilityState={{ busy,
> disabled }}` so a screen reader hears the same thing everyone else sees.
>
> - **`useWorkingAction()`** (module scope in `App.tsx`) is the primitive: `run(key, work)` marks the
>   action in flight, holds the flag for `WORK_FEEDBACK_FLOOR_MS` (450 ms) so the spinner is actually
>   painted, then runs the work and clears it. A second tap while the first is running is ignored, so a
>   double tap cannot send the same command twice — the same rule the disabled button enforces with a
>   finger. Call sites use `workingOn(key, work)`, which returns `{ busy, onPress }` to spread onto the
>   button, so the spinner and the work cannot drift apart.
> - **The floor comes before the work, not after it.** If it came after, the screen would already have
>   changed and the spinner would never be seen. The window is also exactly where a network request
>   runs once a command talks to the API: an asynchronous `work` simply resolves inside it.
> - **Wired to the actions that matter:** wallet `Send`, `Add money`, `Pay bill`, `Save changes`, `Log
>   in` and `Create account` (all of which already went through `apiBusy` and are real API calls), plus
>   the escrow actions — create the contract, pay, release, open or withdraw a dispute, create or
>   revoke a share link, and the seller's accept / dispatch / deliver / decline on the shared link.
> - **Also covered, where the work is on the device rather than the server:** sharing a receipt
>   (`Share` becomes `Preparing…` with a spinner until the PDF is written and the sheet opens — the
>   handler moved into `AppContent` next to the download one so the two share a single `receiptSharing`
>   flag), and the share sheet's `Open WhatsApp` / `Open SMS` / `More apps`, which leave the app and can
>   take a moment to do it.
> - **One shared visual:** `PrimaryButton`, `SecondaryButton`, `AuthPrimaryButton` and `PpAction` take
>   a `busy` prop; the label never changes, so the control the user pressed is the control they see
>   working.
> - **Tests:** `pressButton()` advances timers after every press so those floors land, and four tests
>   pin the behaviour — a tap asserts `busy`/spinner on the button and that a second tap creates only
>   one contract; a held-open API request keeps the bill button working (with no receipt) until the
>   answer arrives; a held-open file write keeps the receipt button on `Preparing…`; and a second tap
>   on `Open WhatsApp` does not open the app twice.
>
> Three expectations in `__tests__/App.test.tsx` were already failing on `main` before this change and
> were corrected while here: the account screen now opens straight onto the profile, the top-up step
> says "Enter any 6 digits", and the spending legend lists only the categories the seeds actually have.

## Install dependencies

Run this after cloning, and again after pulling a branch that changed `package.json`:

```sh
npm install
```

If Metro then shows **"Unable to resolve module …"** or *"Module does not exist in the Haste
module map"*, the dev server was started before the install finished. Restart it with a cleared
cache:

```sh
npm start -- --reset-cache
```

Dependencies added by this app's features:

| Package | Why | Native module? |
| --- | --- | --- |
| `qrcode-generator` | Encodes the agreement share link as a QR matrix | No — zero-dependency pure JS (MIT) |
| `lucide-react-native` | Interface icons (ISC) | Indirectly, through the next row |
| `react-native-svg` | Renders those icons | **Yes** — autolinked, needs a rebuild |
| `react-native-blob-util` | Writes the receipt PDF to the device | **Yes** — autolinked, needs a rebuild |

QR codes are still rendered from a `data:image/png;base64,` URI built by
`src/protectedPayment/qr.ts`; that path deliberately avoids SVG and was not changed when the icons
moved to Lucide.

### Sending money

Four steps, one decision at a time: **recipient** → **amount** → **review** → **code**.

The first screen asks the one question a transfer actually has: *where is the money going*. A segmented
control picks the lane — **Mobile money** or **Bank account** — and only the fields for that lane are
rendered. A mobile wallet is reached by MSISDN, so choosing the operator reveals its number field (an
unselected wallet has no number to ask for); a bank account is reached by bank plus account number, so
the same tab reveals a bank picker instead. Once the destination is complete it is shown back as a chip —
mark, name, where it lands — and that chip is carried through the remaining steps, because the question
a transfer screen has to keep answering while you type an amount is *to whom*.

Two rules hold across the flow:

- **The mark, not the name.** A wallet row shows the operator's logo, the way the top-up review does.
  A bank has no licensed artwork to ship, so the same slot prints its acronym in a tinted tile — a
  letter tile is honest about standing in, where an invented logo is not. Both keep the institution's
  name as the accessibility label.
- **Nothing is prefilled.** A form that arrives half-filled is the version that gets sent by accident.
  Tapping a saved beneficiary fills the form for that beneficiary's own lane instead.

**What it costs is shown while it is typed.** A bank transfer is a flat TZS 500; a move into a mobile
wallet is 1% of the amount, floored at TZS 50 and capped at TZS 1,200 (`transferFee`). The amount screen
prints the fee, the total that leaves the wallet, and the balance after it, so a charge is never
discovered on the last step. The fee is recorded on the ledger entry (`Transaction.fee`) rather than
recomputed later, and it is deducted from the balance together with the transfer — a receipt may only
print a fee the ledger actually charged.

**The last step is a one-time code, not the app PIN** — the same shape `Add money` uses. The PIN is what
unlocks the app; it is not evidence that the person holding the phone approved *this* transfer. The code
goes to the account holder's own number, the screen names the total that will leave the wallet, and
`Resend code` clears the boxes and says where the new one went.

### Payment receipts

Every payment receipt screen can be **shared** and **downloaded**, and both carry the same document:
the receipt PDF. Share writes it to the cache directory and hands it to the platform's file sheet;
Download writes it to the app's documents directory and opens it. The plain-text form survives only as
the fallback when no file could be written, so there is still a way to send the receipt.

The PDF is produced by `src/receiptPdf.ts`, which writes the page itself — tracked small caps, real
Helvetica and Helvetica-Bold advance widths from the Adobe AFM metrics, a Courier reference, bezier
rounded rectangles for the status pill and summary plate — so the app carries no PDF library. That
module is pure functions over strings and byte arrays, which means Jest asserts the actual file:
header, `%%EOF`, `/Length` honesty, 20-byte xref entries, and that every offset lands on the object it
claims. Generated samples were also checked with two independent parsers, `pypdf` and MuPDF
(`pymupdf`), and rendered to PNG for a visual pass — which is how the two layout defects (a brand line
printed over the title, and a status pill the same colour as the band behind it) were caught.

React Native core has no file system, so writing those bytes needs `react-native-blob-util`. The file
is written to the app's own documents directory, which requires no runtime permission on either
platform, and then handed to the system viewer. **A device with no PDF app still gets the file**: the
save message reports success and the failed open is deliberately silent, because the two failures mean
different things to the user.

A receipt is the one screen that shows everything the ledger holds, so its *outbound* copy is where the
payload rules (`src/protectedPayment/share.ts`, PD-02/PD-03/NOTIF-04) actually bite: institution names
are replaced with "a partner institution" and runs of nine or more digits are masked before the
document is produced — both the downloaded file and the one handed to the share sheet — and the approved
not-proof-of-payment line is printed on it. The fallback text is redacted the same way. The screen
keeps the full record. `assertSharePayloadSafe` is called at send time, so a future ledger field that
carries something forbidden fails in development instead of shipping.

`INSTITUTION_TOKENS` is written against acronyms, so the sentence it had to learn is
`National Bank of Commerce`: the ledger stores the name a bank picker shows, and an acronym-only pattern
let that one destination walk out of the app in full. Because the list is a rule kept in two places, the
test suite reads `TRANSFER_BANKS` and the operator list out of `App.tsx` and requires every name to match
the pattern — adding a bank to the picker without adding it to PD-02 fails the build.

Because `react-native-svg` and `react-native-blob-util` are autolinked native code, this branch needs a **rebuild**, not a Metro
reload:

```sh
npm install
cd ios && pod install && cd ..   # iOS only
npm run android                  # or npm run ios
```

## Verify your work

```sh
npm test          # jest: engine, sharing and UI flows
npm run lint      # eslint
npm run typecheck # tsc for app code and for the test project
```

# Getting Started

> **Note**: Make sure you have completed the [Set Up Your Environment](https://reactnative.dev/docs/set-up-your-environment) guide before proceeding.

## Step 1: Start Metro

First, you will need to run **Metro**, the JavaScript build tool for React Native.

To start the Metro dev server, run the following command from the root of your React Native project:

```sh
# Using npm
npm start

# OR using Yarn
yarn start
```

## Step 2: Build and run your app

With Metro running, open a new terminal window/pane from the root of your React Native project, and use one of the following commands to build and run your Android or iOS app:

### Android

```sh
# Using npm
npm run android

# OR using Yarn
yarn android
```

### iOS

New apps use Swift Package Manager (SPM) for iOS dependencies. `init` sets this up for you, so you do not need CocoaPods or `pod install`.

```sh
# Using npm
npm run ios

# OR using Yarn
yarn ios
```

When you add or remove a native library, the next iOS build picks up the change. To refresh the Swift Package Manager setup by hand, run:

```sh
npx react-native spm update
```

If `init` printed a warning that the Swift Package Manager setup failed, run this command in the project folder, then try again:

```sh
npx react-native spm add --deintegrate
```

#### Using CocoaPods instead

To create a new app with CocoaPods, add `--skip-spm` to the `init` command:

```sh
npx @react-native-community/cli@latest init MyApp --skip-spm
```

To switch an existing app from Swift Package Manager to CocoaPods, run:

```sh
npx react-native spm deinit
bundle install
cd ios && bundle exec pod install
```

With CocoaPods, run `bundle exec pod install` again each time you update your native dependencies. For more information, see the [CocoaPods Getting Started guide](https://guides.cocoapods.org/using/getting-started.html).

If everything is set up correctly, you should see your new app running in the Android Emulator, iOS Simulator, or your connected device.

This is one way to run your app — you can also build it directly from Android Studio or Xcode.

## Step 3: Modify your app

Now that you have successfully run the app, let's make changes!

Open `App.tsx` in your text editor of choice and make some changes. When you save, your app will automatically update and reflect these changes — this is powered by [Fast Refresh](https://reactnative.dev/docs/fast-refresh).

When you want to forcefully reload, for example to reset the state of your app, you can perform a full reload:

- **Android**: Press the <kbd>R</kbd> key twice or select **"Reload"** from the **Dev Menu**, accessed via <kbd>Ctrl</kbd> + <kbd>M</kbd> (Windows/Linux) or <kbd>Cmd ⌘</kbd> + <kbd>M</kbd> (macOS).
- **iOS**: Press <kbd>R</kbd> in iOS Simulator.

## Congratulations! :tada:

You've successfully run and modified your React Native App. :partying_face:

### Now what?

- If you want to add this new React Native code to an existing application, check out the [Integration guide](https://reactnative.dev/docs/integration-with-existing-apps).
- If you're curious to learn more about React Native, check out the [docs](https://reactnative.dev/docs/getting-started).

# Troubleshooting

If you're having issues getting the above steps to work, see the [Troubleshooting](https://reactnative.dev/docs/troubleshooting) page.

# Learn More

To learn more about React Native, take a look at the following resources:

- [React Native Website](https://reactnative.dev) - learn more about React Native.
- [Getting Started](https://reactnative.dev/docs/environment-setup) - an **overview** of React Native and how setup your environment.
- [Learn the Basics](https://reactnative.dev/docs/getting-started) - a **guided tour** of the React Native **basics**.
- [Blog](https://reactnative.dev/blog) - read the latest official React Native **Blog** posts.
- [`@facebook/react-native`](https://github.com/facebook/react-native) - the Open Source; GitHub **repository** for React Native.
