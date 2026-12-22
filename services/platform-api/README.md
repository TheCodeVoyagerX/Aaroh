# Aaroh Platform API

The sponsored activation module builds a short-lived, unsigned Stellar transaction that creates a wallet with zero XLM and adds a USDC trustline. The sponsor supplies the sequence number, fees, and three base reserves. The wallet signs locally. Before sponsor signing, the module checks the wallet signature and the full transaction hash against the server-stored intent. [Stellar sponsored reserves](https://developers.stellar.org/docs/build/guides/transactions/sponsored-reserves)

The service integration still needs authenticated endpoints that resolve the verified wallet from the session, persist and atomically claim intents, reserve sponsor sequence numbers and treasury quotas, sign through managed key storage, and reconcile confirmed ledger results. The mobile app continues to use its current Testnet flow until those endpoints are available.

## Verification

From `services/platform-api`, using Node.js 22.19 or later:

```sh
npm ci
npm run typecheck
npm test
```

To verify the account and trustline on a disposable standalone ledger, run:

```sh
docker run --rm -p 127.0.0.1:18100:8000 stellar/quickstart:latest --local --enable horizon,rpc
```

Once Horizon is ready, run `AAROH_TEST_LOCAL_LEDGER=1 npm test` from `services/platform-api`. The ledger test checks the wallet’s zero XLM balance and all three sponsored reserves, including the trustline for a local USDC fixture. [Stellar Quickstart](https://developers.stellar.org/docs/tools/quickstart/advanced-usage/run-command-examples)
