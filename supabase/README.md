# Aaroh backend (Supabase)

This folder holds everything the Aaroh database needs: schema, row-level security (RLS), storage policies, the `link-wallet` Edge Function, and security tests. Change the database only through new files in `migrations/`, never in the dashboard.

## Data model

| Object | Purpose | Client access |
| --- | --- | --- |
| `profiles` | One row per Supabase Auth user, created by a trigger on sign-up: display name, avatar path, language, KYC tier | Read own row. Update `display_name`, `avatar_path`, `language` only |
| `stellar_accounts` | Wallets the user has proven they control. `aaroh_id` is derived from the public key | Read own rows. Written only by `link-wallet` |
| `transfers` | The sender's record of a USDC payment, with an optional note for the recipient | Sender inserts from their own linked wallet and updates status fields. Sender and recipient can read |
| `lookup_accounts(text[])` | Exact-match directory by Aaroh ID or public key, at most 50 per call | Signed-in users |
| `avatars` bucket | Public profile photos, 2 MiB maximum, JPEG/PNG/WebP | Write only under `<user id>/` |

Security rules:

- The `anon` role has no access at all. Every query needs a phone-OTP session.
- The database stores no phone numbers (they stay in `auth.users`), PINs, recovery phrases or keys.
- Rows in `transfers` are written by the sender. The app shows an incoming transfer only after Horizon confirms a matching on-chain payment.

## Wallet linking

The app signs a [SEP-53](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0053.md) message that binds the account, the Supabase user id, the network passphrase and a timestamp. The `link-wallet` function checks:

1. The caller's session.
2. The network passphrase.
3. The timestamp (valid for 5 minutes).
4. The signature.

It then calls `link_stellar_account` with the service role. A key linked to another user returns `409`.

`functions/_shared/walletProof.ts` must stay byte-identical to `App/src/services/stellar/walletProof.ts`. CI checks this.

## Local development

Requires the [Supabase CLI](https://supabase.com/docs/guides/local-development/cli/getting-started) and Docker.

```sh
supabase start                     # applies migrations; prints the API URL and keys
supabase functions serve link-wallet
psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" \
  -v ON_ERROR_STOP=1 -f supabase/tests/rls.test.sql
```

Sign in from the app with the test number `+91 1234567890` and code `123456` (`[auth.sms.test_otp]` in `config.toml`). No SMS is sent.

## Hosted project

1. Create a new Supabase project in an India-adjacent region, for example `ap-south-1` (Mumbai).
2. Link the folder and push the schema:

   ```sh
   supabase link --project-ref <project-ref>
   supabase db push
   supabase functions deploy link-wallet
   ```

3. Set the function's network if it isn't Testnet:

   ```sh
   supabase secrets set STELLAR_NETWORK_PASSPHRASE="Public Global Stellar Network ; September 2015"
   ```

4. In **Authentication → Providers**:
   - Enable **Phone** with an SMS provider, or add test phone numbers for a test project.
   - Disable email sign-up and anonymous sign-ins.
5. Put the project URL and publishable (anon) key in the app's EAS environment as `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY`. The service-role key never leaves Supabase.
