// Run with: npm test (Node 22.18+ strips TypeScript types natively).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Keypair } from '@stellar/stellar-sdk/base';
import {
  WALLET_PROOF_MAX_AGE_MS,
  signMessage,
  signWalletLink,
  verifyWalletLink,
} from '../src/services/stellar/walletProof.ts';

const TESTNET = 'Test SDF Network ; September 2015';

test('matches the SEP-53 reference vector', () => {
  const keypair = Keypair.fromSecret('SAKICEVQLYWGSOJS4WW7HZJWAHZVEEBS527LHK5V4MLJALYKICQCJXMW');
  assert.equal(keypair.publicKey(), 'GBXFXNDLV4LSWA4VB7YIL5GBD7BVNR22SGBTDKMO2SBZZHDXSKZYCP7L');
  assert.equal(
    signMessage(keypair, 'Hello, World!'),
    'fO5dbYhXUhBMhe6kId/cuVq/AfEnHRHEvsP8vXh03M1uLpi5e46yO2Q8rEBzu3feXQewcQE5GArp88u6ePK6BA==',
  );
});

test('a wallet-link proof verifies only for the exact claim', () => {
  const keypair = Keypair.random();
  const claim = {
    publicKey: keypair.publicKey(),
    userId: '00000000-0000-4000-8000-00000000000a',
    networkPassphrase: TESTNET,
    issuedAt: new Date().toISOString(),
  };
  const signature = signWalletLink(keypair, claim);

  assert.equal(verifyWalletLink(claim, signature), null);
  assert.equal(verifyWalletLink({ ...claim, userId: '00000000-0000-4000-8000-00000000000b' }, signature), 'invalid_signature');
  assert.equal(verifyWalletLink({ ...claim, networkPassphrase: 'Public Global Stellar Network ; September 2015' }, signature), 'invalid_signature');
  assert.equal(verifyWalletLink({ ...claim, publicKey: Keypair.random().publicKey() }, signature), 'invalid_signature');
  assert.equal(verifyWalletLink(claim, signature, Date.now() + WALLET_PROOF_MAX_AGE_MS + 1000), 'expired');
  assert.equal(verifyWalletLink({ ...claim, issuedAt: '2026-12-14' }, signature), 'invalid_timestamp');
  assert.equal(verifyWalletLink(claim, 'not-a-signature'), 'invalid_signature');
  assert.equal(verifyWalletLink({ ...claim, publicKey: 'GABC' }, signature), 'invalid_public_key');
});

test('refuses to sign a claim for a different key', () => {
  const claim = {
    publicKey: Keypair.random().publicKey(),
    userId: '00000000-0000-4000-8000-00000000000a',
    networkPassphrase: TESTNET,
    issuedAt: new Date().toISOString(),
  };
  assert.throws(() => signWalletLink(Keypair.random(), claim));
});
