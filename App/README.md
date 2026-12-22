# Aaroh Mobile

Expo and React Native app for self-custody USDC transfers on Stellar Testnet. The app derives Stellar accounts from recovery phrases, unlocks the local signing vault with the wallet PIN, and submits signed transactions to Horizon.

## Local setup

Use Node.js 22.19 or newer.

```sh
npm ci
cp .env.example .env
npm start
```

The backend is the Supabase project in [../supabase](../supabase/README.md): apply its migrations and deploy the `link-wallet` Edge Function, then set `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY`. Sign-in always goes through Supabase phone OTP. For local work, use the test number configured in [supabase/config.toml](../supabase/config.toml) and set `EXPO_PUBLIC_DEV_MODE=true` to show it on the sign-in screen.

## Test a transfer

1. Set up the [hosted Testnet backend](../supabase/README.md#hosted-project) and configure two distinct phone OTP test identities. From `App/`, build an Android APK with `eas build --platform android --profile preview` using that project's URL and publishable key.
2. Install the preview APK on two devices or isolated Android profiles. Sign in with a different test identity on each and finish wallet creation. Verify that both show an Aaroh ID. Force-close and reopen the app, then unlock with the PIN and confirm the same wallet and profile are available without another OTP.
3. Tap **Get Test USDC** on each install. Enter its wallet PIN to activate the Stellar account and establish its USDC trustline. Open the [Circle faucet](https://faucet.circle.com/), select **Stellar Testnet**, and fund the sender with test USDC. Pull to refresh the balance.
4. Send a small amount to the recipient's Aaroh ID. Open the receipt in Stellar Expert and verify the amount, destination, and USDC issuer. Refresh the recipient's balance and activity and verify the same payment is shown once. Record the build version and public Testnet transaction hash.

If the recipient has no trustline, complete **Get Test USDC** on their install first. If a submission is pending, check its transaction hash before retrying.

An Aaroh ID (`aaroh-` plus 12 characters of the public key) resolves only after its owner links the wallet to their profile with a signed message. Payment QRs bind the recipient and amount to the configured Stellar network and USDC issuer. Incoming payments appear in activity only after Horizon confirms the matching on-chain payment.

## Verify wallet recovery

Use a disposable Testnet wallet. In **Profile → Recovery phrase**, unlock with your PIN, write down the phrase offline, and complete the word check. Verify on the device that screenshots and recordings are blocked and that backgrounding the app clears the phrase. On a second install, sign in with the same test identity, restore from the phrase, and confirm that the Stellar address and balance match. On the original install, use **Forgot PIN → Use recovery phrase** to verify same-device PIN reset. A different valid phrase should leave the original wallet accessible with its existing PIN.

To check PIN backoff, enter five incorrect PINs on the disposable wallet. Force-close and reopen Aaroh and verify that the delay still applies. Wallet login, signing, PIN change, and viewing the recovery phrase share the same counter. After the delay, a correct PIN resets the counter. Restoring the same wallet with its recovery phrase also resets it.

## Verify and build

```sh
npm exec tsc -- --noEmit
npm test
npm exec expo -- export --platform android --output-dir /tmp/aaroh-android
npm exec expo -- export --platform ios --output-dir /tmp/aaroh-ios
```

The Expo slug is `aaroh`. The native application IDs remain `in.taara.app` so a signed update can retain the installed wallet and app data. The deep-link scheme is `aaroh://`. Link the appropriate Aaroh EAS project before making cloud builds and configure its Supabase variables in the corresponding EAS environment. [Expo environment variables](https://docs.expo.dev/eas/environment-variables/)
