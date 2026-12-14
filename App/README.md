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

1. Create two test wallets on separate devices or app installs. Keep each recovery phrase.
2. Tap **Get Test USDC** on each device. Enter its wallet PIN to activate the Stellar account and establish its trustline.
3. Open the [Circle faucet](https://faucet.circle.com/), select **Stellar Testnet**, and fund the sender with test USDC. Pull to refresh.
4. Send to the recipient's Stellar address, Aaroh ID, or payment QR. Check the receipt in Stellar Expert and refresh the recipient's balance.

An Aaroh ID (`aaroh-` plus 12 characters of the public key) resolves only after its owner links the wallet to their profile with a signed message. Payment QRs bind the recipient and amount to the configured Stellar network and USDC issuer. Incoming payments appear in activity only after Horizon confirms the matching on-chain payment.

## Verify and build

```sh
npm exec tsc -- --noEmit
npm test
npm exec expo -- export --platform android --output-dir /tmp/aaroh-android
npm exec expo -- export --platform ios --output-dir /tmp/aaroh-ios
```

The Expo slug is `aaroh`. The native application IDs remain `in.taara.app` so a signed update can retain the installed wallet and app data. The deep-link scheme is `aaroh://`. Link the appropriate Aaroh EAS project before making cloud builds and configure its Supabase variables in the corresponding EAS environment. [Expo environment variables](https://docs.expo.dev/eas/environment-variables/)
