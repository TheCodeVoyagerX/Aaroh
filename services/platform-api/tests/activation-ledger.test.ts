import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Horizon } from '@stellar/stellar-sdk';
import { Keypair, Networks, Transaction } from '@stellar/stellar-sdk/base';
import { buildActivationIntent, verifyActivationReply } from '../src/sponsorship/activation.ts';

const horizonUrl = 'http://127.0.0.1:18100';

test('the standalone ledger activates a wallet with zero XLM and sponsored USDC reserves', {
  skip: process.env.AAROH_TEST_LOCAL_LEDGER !== '1',
  timeout: 60_000,
}, async () => {
  const root = await fetch(horizonUrl, { signal: AbortSignal.timeout(5_000) });
  assert.equal(root.ok, true);
  assert.equal((await root.json()).network_passphrase, Networks.STANDALONE);

  const server = new Horizon.Server(horizonUrl, { allowHttp: true });
  const sponsor = Keypair.random();
  const issuer = Keypair.random();
  const walletKey = Keypair.random();
  for (const key of [sponsor, issuer]) {
    const response = await fetch(`${horizonUrl}/friendbot?addr=${key.publicKey()}`, {
      signal: AbortSignal.timeout(20_000),
    });
    assert.equal(response.ok, true, await response.text());
  }

  const wallet = { userId: 'local-test-user', publicKey: walletKey.publicKey() };
  const sponsorAccount = await server.loadAccount(sponsor.publicKey());
  const previousSponsoring = sponsorAccount.num_sponsoring;
  const intent = buildActivationIntent(wallet, {
    networkPassphrase: Networks.STANDALONE,
    sponsorAccount,
    usdcIssuer: issuer.publicKey(),
    feePerOperation: 100,
  });

  const unsigned = new Transaction(intent.unsignedXdr, Networks.STANDALONE);
  unsigned.sign(walletKey);
  const reply = verifyActivationReply(intent, wallet, unsigned.toXDR());
  reply.sign(sponsor);
  const result = await server.submitTransaction(reply);
  assert.equal(result.hash, intent.transactionHash);

  const activated = await server.loadAccount(wallet.publicKey);
  assert.equal(activated.sponsor, sponsor.publicKey());
  assert.equal(activated.num_sponsored, 3);
  assert.ok(activated.balances.some((balance) => balance.asset_type === 'native' && balance.balance === '0.0000000'));
  assert.ok(activated.balances.some((balance) => balance.asset_type === 'credit_alphanum4' &&
    balance.asset_code === 'USDC' && balance.asset_issuer === issuer.publicKey() &&
    balance.sponsor === sponsor.publicKey()));
  const updatedSponsor = await server.loadAccount(sponsor.publicKey());
  assert.equal(updatedSponsor.num_sponsoring, previousSponsoring + 3);
});
