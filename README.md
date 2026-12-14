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

The wallet signs on-device and submits classic Stellar transactions directly to Horizon. Supabase supports the app's profiles, local aliases, and activity. The deployed Soroban vaults operate on the same network through Stellar Asset Contracts. You can inspect and exercise them independently with Stellar CLI.

```mermaid
flowchart LR
    subgraph Mobile["Expo mobile app"]
        UI["Wallet, activity, and personal QR"]
        Sign["Encrypted keystore and local signing"]
        UI --> Sign
    end

    UI -->|"Profiles, aliases, activity"| DB[("Supabase demo database")]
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
| **Profiles and activity** | Supabase and PostgreSQL for profiles, Aaroh ID lookups, and the app's activity view. The chain supplies transaction confirmation. | [Demo schema](App/supabase_schema.sql) |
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

Prerequisites are **Node.js 22.19 or newer**, an Android or iOS Expo environment, and a dedicated Supabase project for testing.

1. Apply the [demo SQL schema](App/supabase_schema.sql) to your development project. Its table policies are permissive and intended for test data.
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
   | `EXPO_PUBLIC_DEV_MODE` | `false` for Supabase phone OTP, or `true` for the local test setup |

   Enable phone OTP with a Supabase SMS provider or follow the local test-identity setup in the [mobile guide](App/README.md). The full variable template lives in [`App/.env.example`](App/.env.example).

4. Start Expo and open the dev server from an Android or iOS device or emulator.

   ```sh
   npm start
   ```

### Test a transfer

1. Create two wallets on separate app installs using separate test identities.
2. On each wallet, tap **Get Test USDC** and unlock it. This funds the Stellar account with test XLM and adds its USDC trustline.
3. Select **Stellar Testnet** in the Circle faucet, fund the sender's public address, and refresh the wallet. [Circle Testnet Faucet](https://faucet.circle.com/)
4. Send test USDC to the second wallet by address, Aaroh ID, or personal QR. Check the receipt in Stellar Expert and refresh the recipient's balance.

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

[CI](.github/workflows/ci.yml) runs the app type-check, an Android bundle export, and a dependency audit. It also runs contract formatting, Clippy, tests, and a Wasm build with Stellar CLI 30.0.1, plus a secret scan, on every push and pull request.

## Verify on Stellar

| Contract | Contract ID | Deployment transaction | Wasm SHA-256 |
|---|---|---|---|
| Strategy Vault | [`CAJIJCKFHRBBZBMHJ6S3RVFHWRXNSC3YIKCWD3NCILDRWPYYCXYIMFEV`](https://stellar.expert/explorer/testnet/contract/CAJIJCKFHRBBZBMHJ6S3RVFHWRXNSC3YIKCWD3NCILDRWPYYCXYIMFEV) | [`af02a9f41040aeae2450c1f55e64865e431f9978d757729c69c9567fb6e74885`](https://stellar.expert/explorer/testnet/tx/af02a9f41040aeae2450c1f55e64865e431f9978d757729c69c9567fb6e74885) | `53078dd224bd26268d6c77d3f2f366f3b88e34e139d75fd7957a70e8c4196ff3` |
| Vault Factory | [`CBY7ORJ36NGUK4OWS3ODMX36DR3WPCXNHHGGLMOLSO4X6UK2LZUWCNCK`](https://stellar.expert/explorer/testnet/contract/CBY7ORJ36NGUK4OWS3ODMX36DR3WPCXNHHGGLMOLSO4X6UK2LZUWCNCK) | [`cce3633a96170010faac4306d58e4420d815979e8e0d86d840cd44b95633683f`](https://stellar.expert/explorer/testnet/tx/cce3633a96170010faac4306d58e4420d815979e8e0d86d840cd44b95633683f) | `bf9e3a4345b25f48508ff848f7056e1dbb96574bc0ee0eab69b26614bd5c405b` |

Both deployments succeeded on Stellar Testnet. The retrieved Wasm matched the local builds byte for byte, and an owner deposit and withdrawal of **0.01 test XLM** returned the reference vault to zero. [Deposit transaction](https://stellar.expert/explorer/testnet/tx/4b8d1feb66d232d89b3884028e8d91112593bd7c976c557f6ba86d866d7c4c50) · [Withdrawal transaction](https://stellar.expert/explorer/testnet/tx/7397bce37b63222e2a55b6e85ab8d1f57ae9c932d165627d1ec93f84bac1f918)

The reference vault uses Testnet XLM and Circle USDC. Its oracle and router are unset. Use the factory to create a Testnet vault with your own owner address. The demo mobile app handles personal classic Stellar transfers independently.

## Repository layout

```text
App/
  src/screens/          Wallet, profiles, personal transfers, and activity
  src/services/         Local wallet, Horizon, and Supabase integration
  src/utils/            Aaroh ID, QR payloads, and amount formatting
  supabase_schema.sql   Test database setup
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
