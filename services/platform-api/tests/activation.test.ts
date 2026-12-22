import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Account, Asset, Keypair, Memo, Networks, Transaction, TransactionBuilder } from '@stellar/stellar-sdk/base';
import { buildActivationIntent, verifyActivationReply } from '../src/sponsorship/activation.ts';

const NOW = 1_800_000_000_123;

function setup() {
  const walletKey = Keypair.random();
  const sponsorKey = Keypair.random();
  const wallet = { userId: 'verified-user', publicKey: walletKey.publicKey() };
  const config = {
    networkPassphrase: Networks.TESTNET,
    sponsorAccount: new Account(sponsorKey.publicKey(), '7'),
    usdcIssuer: Keypair.random().publicKey(),
    feePerOperation: 100,
  };
  const intent = buildActivationIntent(wallet, config, NOW);
  return { walletKey, sponsorKey, wallet, config, intent };
}

test('sets zero starting balance, the USDC issuer, and the expected operation sources', () => {
  const { config, intent, wallet, sponsorKey } = setup();
  const tx = new Transaction(intent.unsignedXdr, Networks.TESTNET);
  const [begin, create, changeTrust, end] = tx.operations;
  assert.deepEqual(tx.operations.map((op) => op.type), [
    'beginSponsoringFutureReserves', 'createAccount', 'changeTrust', 'endSponsoringFutureReserves',
  ]);
  assert.equal(tx.source, sponsorKey.publicKey());
  assert.equal(tx.sequence, '8');
  assert.equal(config.sponsorAccount.sequenceNumber(), '7');
  assert.equal(tx.fee, '400');
  assert.equal(tx.signatures.length, 0);
  assert.equal(tx.timeBounds?.maxTime, String(Math.floor(NOW / 1000) + 60));
  assert.ok(begin.type === 'beginSponsoringFutureReserves' && begin.sponsoredId === wallet.publicKey);
  assert.ok(create.type === 'createAccount' && create.destination === wallet.publicKey && Number(create.startingBalance) === 0);
  assert.ok(changeTrust.type === 'changeTrust' && changeTrust.source === wallet.publicKey);
  assert.ok(changeTrust.line instanceof Asset);
  assert.equal(changeTrust.line.getCode(), 'USDC');
  assert.equal(changeTrust.line.getIssuer(), config.usdcIssuer);
  assert.equal(end.source, wallet.publicKey);
});

test('accepts only a current reply signed by the verified wallet for the exact intent', () => {
  const { walletKey, wallet, intent } = setup();
  const tx = new Transaction(intent.unsignedXdr, Networks.TESTNET);
  assert.throws(() => verifyActivationReply(intent, wallet, tx.toXDR(), NOW), /wallet signature/);
  tx.sign(walletKey);
  assert.equal(verifyActivationReply(intent, wallet, tx.toXDR(), NOW).toXDR(), tx.toXDR());

  assert.throws(() => verifyActivationReply(intent, { ...wallet, userId: 'other-user' }, tx.toXDR(), NOW), /different wallet/);
  assert.throws(() => verifyActivationReply(intent, { ...wallet, publicKey: Keypair.random().publicKey() }, tx.toXDR(), NOW), /different wallet/);
  assert.throws(() => verifyActivationReply(intent, wallet, tx.toXDR(), intent.expiresAt * 1000), /expired/);
  assert.throws(() => verifyActivationReply(intent, wallet, 'not-xdr', NOW), /envelope/);
  assert.throws(() => verifyActivationReply(intent, wallet, 'x'.repeat(2_049), NOW), /envelope/);

  const modified = TransactionBuilder.cloneFrom(tx, { memo: Memo.text('changed') }).build();
  modified.sign(walletKey);
  assert.throws(() => verifyActivationReply(intent, wallet, modified.toXDR(), NOW), /does not match/);
});

test('rejects signatures from another account or network, extra signatures, and fee bumps', () => {
  const { walletKey, sponsorKey, wallet, intent } = setup();

  const wrongKey = new Transaction(intent.unsignedXdr, Networks.TESTNET);
  wrongKey.sign(sponsorKey);
  assert.throws(() => verifyActivationReply(intent, wallet, wrongKey.toXDR(), NOW), /wallet signature/);

  const wrongNetwork = new Transaction(intent.unsignedXdr, Networks.PUBLIC);
  wrongNetwork.sign(walletKey);
  assert.throws(() => verifyActivationReply(intent, wallet, wrongNetwork.toXDR(), NOW), /wallet signature/);

  const extra = new Transaction(intent.unsignedXdr, Networks.TESTNET);
  extra.sign(walletKey, sponsorKey);
  assert.throws(() => verifyActivationReply(intent, wallet, extra.toXDR(), NOW), /wallet signature/);
  const feeBump = TransactionBuilder.buildFeeBumpTransaction(sponsorKey.publicKey(), '100', extra, Networks.TESTNET);
  assert.throws(() => verifyActivationReply(intent, wallet, feeBump.toXDR(), NOW), /envelope/);
});
