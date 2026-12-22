<p align="center">
  <img src="assets/brand/aaroh-mark.png" alt="Aaroh mint ascent mark" width="104" height="104">
</p>

<h1 align="center">Aaroh · आरोह</h1>

<p align="center"><strong>Trade from a wallet you control.</strong></p>
<p align="center">A self-custody wallet on Stellar Testnet and the foundation for an INR-first exchange.</p>

<p align="center">
  <img src="https://img.shields.io/badge/Expo-54-16282B?style=flat-square&amp;logo=expo&amp;logoColor=white" alt="Expo 54">
  <img src="https://img.shields.io/badge/React%20Native-0.81-16282B?style=flat-square&amp;logo=react&amp;logoColor=61DAFB" alt="React Native 0.81">
  <img src="https://img.shields.io/badge/TypeScript-16282B?style=flat-square&amp;logo=typescript&amp;logoColor=93C9FF" alt="TypeScript">
  <img src="https://img.shields.io/badge/Supabase-16282B?style=flat-square&amp;logo=supabase&amp;logoColor=66E8BA" alt="Supabase">
  <img src="https://img.shields.io/badge/Stellar-Testnet-16282B?style=flat-square&amp;logo=stellar&amp;logoColor=white" alt="Stellar Testnet">
  <img src="https://img.shields.io/badge/Rust-Soroban-16282B?style=flat-square&amp;logo=rust&amp;logoColor=white" alt="Rust and Soroban">
</p>

<p align="center">
  <a href="#product-idea">Product</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#run-locally">Quickstart</a> ·
  <a href="#verify-on-stellar">On-chain proof</a> ·
  <a href="#contributing">Contributing</a>
</p>

## Product idea

Imagine entering **₹500**, seeing exactly what you would receive and what the trade costs, then approving it from your own wallet. That is the exchange Aaroh is building for India. **Self-custody** means your device holds the key that authorizes your transactions. Your account balance and confirmed transfers can be checked on Stellar.

The planned **Simple** experience starts with a rupee amount and a clear quote. **Pro** adds the live list of buy and sell orders, charts, and limit orders. A future Tax Center will connect confirmed trades to their INR values, cost basis, and reporting records. User-owned strategy vaults provide the foundation for scheduled buys and price-triggered orders.

### What works today

| Area | Current status |
| --- | --- |
| **Mobile wallet** | Create a Stellar account, unlock the encrypted wallet on-device, and view its test USDC balance. |
| **Testnet funding** | Use Friendbot to activate the account, add the Circle USDC trustline, and request test USDC through Circle. |
| **Personal transfers** | Send to a Stellar address, an Aaroh ID, or a personal QR. Open the confirmed receipt in Stellar Expert. |
| **Soroban contracts** | The Strategy Vault and Vault Factory are deployed on Testnet. Owner deposits and withdrawals were verified on-chain. Strategy rules are covered by tests with mock oracle and router adapters. |

Order-book trading, bank transfers, fee sponsorship, the Tax Center, and in-app strategy execution are planned. Use test identities and test funds with the current build.

## Architecture

### Current Testnet system

The wallet signs on-device and submits classic Stellar transactions directly to Horizon. Supabase stores profiles, verified wallet links, and transfer notes behind row-level security. A wallet is linked to a profile only after it signs a SEP-53 message, and incoming transfers are shown only after Horizon confirms the payment. The deployed Soroban vaults operate on the same network through Stellar Asset Contracts. You can inspect and exercise them independently with Stellar CLI.

```mermaid
flowchart LR
    subgraph Mobile["Expo mobile app"]
        UI["Wallet, activity, and personal QR"]
        Sign["Encrypted keystore and local signing"]
        UI --> Sign
    end

    UI -->|"Phone OTP session, profiles, activity (RLS)"| DB[("Supabase")]
    Sign -->|"SEP-53 wallet proof"| Fn["link-wallet Edge Function"]
    Fn --> DB
    UI -->|"Balances and confirmation"| Horizon["Horizon"]
    Sign -->|"Signed classic transaction"| Horizon
    Horizon <--> Ledger["Stellar Testnet"]
    Faucet["Friendbot and Circle faucets"] -->|"Test XLM and test USDC"| Ledger

    CLI["Stellar CLI"] --> RPC["Stellar RPC"]
    RPC --> Factory["Soroban Vault Factory"]
    Factory --> Vault["Owner-controlled Strategy Vault"]
    Vault -->|"Deposit and withdraw through asset contracts"| Ledger
```

| Layer | Technology and responsibility | Code |
| --- | --- | --- |
| **Mobile** | Expo, React Native, and TypeScript for onboarding, wallet screens, scanning, and receipts. | [`App/`](App/) |
| **Keys and signing** | Stellar SDK and SEP-5 for key derivation, with scrypt and AES-256-GCM for the local vault in Expo SecureStore. | [Wallet](App/src/services/wallet.ts) · [Key derivation](App/src/services/stellar/keys.ts) |
| **Classic Stellar** | Horizon for account reads and signed transaction submission. QR requests bind the recipient and amount to the Stellar network and USDC issuer. | [Payments](App/src/services/blockchain.ts) · [QR format](App/src/utils/qrCode.ts) |
| **Profiles and activity** | Supabase Auth (phone OTP), PostgreSQL with row-level security, and an Edge Function that links wallets after a SEP-53 signature check. Exact-match Aaroh ID lookup; no phone numbers, PINs, or keys in the database. Horizon confirms every payment shown. | [Migrations](supabase/migrations/) · [RLS tests](supabase/tests/rls.test.sql) · [link-wallet](supabase/functions/link-wallet/index.ts) |
| **Smart contracts** | Rust, Soroban SDK, and Stellar RPC. The factory creates a vault with a named owner, keeper, and allowed asset pair. | [Strategy Vault](contracts/strategy-vault/) · [Vault Factory](contracts/vault-factory/) |

A **trustline** lets an account hold a specific asset such as Circle USDC. A **keeper** is a service that can trigger a strategy the owner has configured. The vault checks the strategy's timing or trigger price, price freshness, expiry, spending cap, and minimum output before a swap can settle. Only the owner can withdraw or change the keeper.

### Planned exchange system

The platform API will prepare quotes and unsigned transactions for the wallet. A fee sponsor will check the signed transaction against the quote before paying the network fee. A chain indexer will read confirmed fills and feed the portfolio and Tax Center. For INR funding, the proposed first route uses a banking partner and settles the crypto leg in USDC.

```mermaid
flowchart TB
    subgraph Clients["Clients"]
        Mobile["Mobile wallet"]
        Web["Pro web terminal"]
        Console["Operations and compliance console"]
    end

    subgraph Platform["Platform services"]
        API["Platform API: wallet sessions, quotes, orders"]
        Sponsor["Fee and reserve sponsor"]
        Portfolio["Portfolio and Tax Center"]
        Compliance["Identity checks and compliance"]
        Anchor["Stellar Anchor: INR deposits and withdrawals"]
    end

    subgraph Workers["Background services"]
        Indexer["Chain indexer"]
        Keeper["Strategy keeper"]
        Markets["Market data and liquidity"]
        Jobs["Reconciliation and reporting"]
    end

    subgraph Data["Data and keys"]
        DB[("PostgreSQL with per-user policies")]
        Cache[("Redis queues and cache")]
        KMS["Key management for service signers"]
    end

    subgraph Stellar["Stellar network"]
        Classic["Classic accounts, USDC, and Stellar order books"]
        Vault["Soroban Strategy Vaults"]
        Venues["Price oracle and swap router"]
    end

    Mobile -->|"Request quote and sign on-device"| API
    Web --> API
    Console --> Compliance
    API --> Sponsor
    API --> Portfolio
    API --> Compliance
    Mobile --> Anchor
    Compliance -->|"Verify identity"| Identity["Identity and screening providers"]
    Anchor <-->|"INR settlement"| Bank["Bank or payment partner"]
    Anchor -->|"USDC transfer"| Classic

    Sponsor -->|"Validated, fee-bumped transaction"| Classic
    KMS --- Sponsor
    KMS --- Keeper
    Classic -->|"Confirmed fills and transfers"| Indexer
    Vault -->|"Strategy events"| Indexer
    Indexer --> DB
    Portfolio --> DB
    Compliance --> DB
    Classic --> Markets
    Markets --> Cache
    API --> Cache

    Keeper -->|"Trigger an owner-approved strategy"| Vault
    Vault -->|"Price check and swap"| Venues
    Anchor --> Jobs
    Jobs --> DB
```

<details>
<summary>Planned trade, funding, and strategy flows</summary>

- **Simple trade.** The API checks the route and returns the price, fee, and minimum received. The user reviews and signs locally. The sponsor validates and submits, and the app shows the confirmed result when the ledger records it.
- **Pro trade.** The user signs a limit order for the Stellar order book. The indexer follows open orders, partial fills, and cancellations. Confirmed fills update portfolio activity.
- **INR transfer.** A partner anchor handles identity checks and bank settlement. The reconciliation worker matches the payment records to the on-chain USDC transfer.
- **Scheduled buy or price-triggered order.** The owner configures a strategy in their vault. The keeper can call it when due. The vault applies the owner's spending and slippage limits and the oracle price checks.
- **Tax records.** Confirmed fills and INR rate snapshots feed acquisition costs, disposal records, withholding records, and Schedule VDA export. Tax rules and report formats need review before production use.

</details>

## Run locally

### Mobile app

Prerequisites are **Node.js 22.19 or newer**, an Android or iOS Expo environment, and a Supabase project (local with the Supabase CLI and Docker, or hosted).

1. Set up the backend from [supabase/](supabase/README.md): apply the migrations and deploy the `link-wallet` Edge Function.
2. Install dependencies and copy the environment template.

   ```sh
   cd App
   npm ci
   cp .env.example .env
   ```

3. Set the following values in `App/.env`.

   | Variable | Value |
   | --- | --- |
   | `EXPO_PUBLIC_SUPABASE_URL` | Your Supabase development project URL |
   | `EXPO_PUBLIC_SUPABASE_ANON_KEY` | That project's publishable or anon key |
   | `EXPO_PUBLIC_STELLAR_NETWORK` | `testnet` |
   | `EXPO_PUBLIC_DEV_MODE` | `true` only in dev builds, to show the Supabase test phone number |

   Sign-in uses Supabase phone OTP. The local stack uses an SMS provider with placeholder credentials and fixed OTPs for two test numbers. For hosted Testnet, configure the phone provider and test identities in Supabase. See the [backend setup guide](supabase/README.md) and the [app environment template](App/.env.example).

4. Start Expo and open the dev server from an Android or iOS device or emulator.

   ```sh
   npm start
   ```

### Test a transfer

1. Create two wallets on separate app installs using separate test identities.
2. On each wallet, tap **Get Test USDC** and unlock it. This funds the Stellar account with test XLM and adds its USDC trustline.
3. Select **Stellar Testnet** in the Circle faucet, fund the sender's public address, and refresh the wallet. [Circle Testnet Faucet](https://faucet.circle.com/)
4. Send test USDC to the second wallet by address, Aaroh ID, or personal QR. Check the receipt in Stellar Expert and refresh the recipient's balance.

The [Android smoke test](App/README.md#test-a-transfer) covers a preview build against hosted Supabase, including session persistence and recipient activity.

### Build and test

Run the app type check from the repository root.

```sh
npm --prefix App exec tsc -- --noEmit --project App/tsconfig.json
```

For contracts, install rustup and Stellar CLI **30.0.1**. The workspace pins the Rust compiler and Soroban SDK. Run these from the repository root.

```sh
cd contracts
cargo test --locked --workspace
stellar contract build --locked --optimize=false
```

The contract tests cover owner and keeper roles, scheduled buys, stop-loss and take-profit conditions, stale prices, spending caps, and rollback when swap output falls short.

[CI](.github/workflows/ci.yml) runs on pushes to `main` and on pull requests. It type-checks the app, runs its unit tests, exports an Android bundle and audits dependencies. It applies the database migrations, checks row-level security, and tests phone OTP and wallet linking against a local Supabase stack. It also runs contract formatting, Clippy, tests, a Wasm build with Stellar CLI 30.0.1, and a secret scan.

## Verify on Stellar

| Contract | Contract ID | Deployment transaction | Wasm SHA-256 |
|---|---|---|---|
| Strategy Vault | [`CAZ3TKNWFUC4RKTKHKKH3HGYPW2LC2ZROPR5R3Q742TUULJZVHBOWU6K`](https://stellar.expert/explorer/testnet/contract/CAZ3TKNWFUC4RKTKHKKH3HGYPW2LC2ZROPR5R3Q742TUULJZVHBOWU6K) | [`9c790ef7fb6ac73a1dc8d08eb3a7558f762c1761a972dac423fb21e611e90ee7`](https://stellar.expert/explorer/testnet/tx/9c790ef7fb6ac73a1dc8d08eb3a7558f762c1761a972dac423fb21e611e90ee7) | `a7035ab325cc39c0679385d6cdb4b920d950a230fdc2a9989bd7962f2774143d` |
| Vault Factory | [`CDVJVS7DDT3IBDUWENV5FHJQL4RZNMEXN5FMU7AKI3IXV4FHARYHRRFS`](https://stellar.expert/explorer/testnet/contract/CDVJVS7DDT3IBDUWENV5FHJQL4RZNMEXN5FMU7AKI3IXV4FHARYHRRFS) | [`ea54e23041a002ea84b2f58201067cfc547ce0ddd3c0cb30ee24fae752719151`](https://stellar.expert/explorer/testnet/tx/ea54e23041a002ea84b2f58201067cfc547ce0ddd3c0cb30ee24fae752719151) | `bf9e3a4345b25f48508ff848f7056e1dbb96574bc0ee0eab69b26614bd5c405b` |

Both contracts were built with Stellar CLI 30.0.1 from commit `d6d0701`. The Wasm fetched back from Testnet matched the local builds byte for byte. The factory stores the vault Wasm hash `a7035ab3…`. A vault it created, [`CDNMB2FALYVOAGXS2G6P2BJ6ABU5VLV6NTBPJSMTWALL7TEOZ7BDWCMX`](https://stellar.expert/explorer/testnet/contract/CDNMB2FALYVOAGXS2G6P2BJ6ABU5VLV6NTBPJSMTWALL7TEOZ7BDWCMX), runs the same Wasm and has the requested owner. [Factory create transaction](https://stellar.expert/explorer/testnet/tx/4b209431076a317de6371a1d8e2b15136d144193ee9c78d183b1e67bcf8c123e)

An owner deposit and withdrawal of **0.01 test XLM** returned the reference vault to zero. [Deposit transaction](https://stellar.expert/explorer/testnet/tx/9fcc8c734f735978bdd89a2a9b3f14791f4b8d2378a62d1b892294e36f0f0161) · [Withdrawal transaction](https://stellar.expert/explorer/testnet/tx/d96da77939d64ad79683ab69cb37ab7768ca52c2e7589775ed3b7bac7dca58b5)

> **Superseded deployment.** The earlier vault `CAJIJCKF…MFEV` (Wasm `53078dd2…`) and factory `CBY7ORJ3…CNCK` had a price-guard bug: a large price move after strategy creation could permanently block stop-loss and SIP execution. Do not use them.

The reference vault uses Testnet XLM and Circle USDC. Its oracle and router are unset. Use the factory to create a Testnet vault with your own owner address. The demo mobile app handles personal classic Stellar transfers independently.

## Repository layout

```text
App/
  src/screens/          Wallet, profiles, personal transfers, and activity
  src/services/         Local wallet, Horizon, and Supabase integration
  src/utils/            Aaroh ID, QR payloads, and amount formatting
  tests/                Unit tests (npm test)
supabase/
  migrations/           Schema, row-level security, storage policies
  functions/            link-wallet Edge Function (SEP-53 wallet proof)
  tests/                Row-level security and wallet-link integration tests
services/platform-api/  Sponsored activation intents and verification tests
contracts/
  strategy-vault/      Owner and keeper policy, deposits, and settlement
  vault-factory/       Factory for independent Strategy Vault instances
assets/brand/          Aaroh brand mark
```

## Roadmap

| Milestone | What it adds |
| --- | --- |
| **Platform foundation** | Wallet-bound sessions, authorization per user, a ledger indexer, and fee and reserve sponsorship |
| **Testnet trading** | Simple quotes, Pro order books, limit orders, and portfolio activity |
| **INR funding and tax records** | Partner-anchor deposits and withdrawals, bank reconciliation, INR valuations, and Schedule VDA exports |
| **Automated strategies** | In-app vault management and real keeper, oracle, and router integrations |
| **Mainnet preparation** | Independent contract review, app and infrastructure hardening, partner and compliance review, and a controlled beta |

## Contributing

Start with the [mobile guide](App/README.md) or the [contract build instructions](#build-and-test). For a bug report, include the app platform, reproduction steps, expected result, and a Testnet transaction hash if one exists. Keep recovery phrases, signing keys, and Supabase service-role keys out of reports and pull requests.

For a change, describe its effect on the wallet or contract flow and include the relevant type-check, test, or Testnet evidence. Keep wallet signing and contract access checks in the corresponding app or contract layer.

## Testnet boundaries

The demo schema and funding flow use Testnet accounts and development data. Mainnet preparation includes live adapter integration testing, independent contract review, and resolving advisories in native Soroban host dependencies outside the contract Wasm build. [RUSTSEC-2026-0387](https://rustsec.org/advisories/RUSTSEC-2026-0387.html) · [RUSTSEC-2026-0620](https://rustsec.org/advisories/RUSTSEC-2026-0620.html)

## Project history

The project began as C-Pay on Polygon and moved to Stellar under the Taara name. Aaroh carries forward the Stellar wallet and published Testnet deployments. The Polygon relayer, token, and merchant flows were retired. Existing personal Taara QR codes and wallet aliases still work in Aaroh.

**Aaroh (आरोह)** means ascent. [Hindi meaning](https://www.wisdomlib.org/definition/aroh) · [Brand mark](assets/brand/aaroh-mark.png)
