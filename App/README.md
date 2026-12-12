# Aaroh Mobile

Expo and React Native app for self-custody USDC transfers on Stellar Testnet. The app derives Stellar accounts from recovery phrases, unlocks the local signing vault with the wallet PIN, and submits signed transactions to Horizon.

## Local setup

Use Node.js 22.19 or newer.

```sh
npm ci
cp .env.example .env
npm start
```

Apply [supabase_schema.sql](supabase_schema.sql) to an isolated development project with test data. Its table policies are open for local testing. Set `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY` to the project URL and publishable or anon key. For local onboarding, set `EXPO_PUBLIC_DEV_MODE=true` and use the test phone and OTP in [.env.example](.env.example). For normal phone verification, configure a Supabase SMS provider. Profile photo uploads use the optional `profile-images` bucket.

## Test a transfer

1. Create two test wallets on separate devices or app installs. Keep each recovery phrase.
2. Tap **Get Test USDC** on each device. Enter its wallet PIN to activate the Stellar account and establish its trustline.
3. Open the [Circle faucet](https://faucet.circle.com/), select **Stellar Testnet**, and fund the sender with test USDC. Pull to refresh.
4. Send to the recipient's Stellar address, Aaroh ID, or payment QR. Check the receipt in Stellar Expert and refresh the recipient's balance.

Aaroh IDs are app-local aliases. Payment QRs bind the recipient and amount to the configured Stellar network and USDC issuer. Personal QR codes and wallet aliases from the Taara builds still work in Aaroh. C-Pay and merchant payment QRs are retired.

## Verify and build

```sh
npm exec tsc -- --noEmit
npm exec expo -- export --platform android --output-dir /tmp/aaroh-android
npm exec expo -- export --platform ios --output-dir /tmp/aaroh-ios
```

The Expo slug is `aaroh`. The native application IDs remain `in.taara.app` so a signed update can retain the installed wallet and app data. Both `aaroh://` and the earlier `taara://` are registered. Link the appropriate Aaroh EAS project before making cloud builds and configure its Supabase variables in the corresponding EAS environment. [Expo environment variables](https://docs.expo.dev/eas/environment-variables/)
