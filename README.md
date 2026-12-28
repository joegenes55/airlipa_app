This is a new [**React Native**](https://reactnative.dev) project, bootstrapped using [`@react-native-community/cli`](https://github.com/react-native-community/cli).

## AirLipa app prototype

The app includes onboarding and identity review, a wallet dashboard, bank transfers, withdrawals, bill and government payments, protected payments (conditional settlement) with agreement sharing over QR code, WhatsApp and SMS, transaction history, security, notifications, and profile settings. Interactions use local demo state; authentication and payment-provider services are not connected.

> **Terminology — updated 2026-12-25, and the boundary matters.**
>
> - **In-app navigation says "Escrow"** — the dashboard dock action, the Escrow screen title, the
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
