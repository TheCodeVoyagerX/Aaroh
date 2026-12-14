/**
 * Proof that a user controls a Stellar account, used to link the wallet to their profile.
 *
 * The message is signed with SEP-53 (Sign and Verify Messages):
 *   signature = ed25519_sign(sha256("Stellar Signed Message:\n" + message))
 * so it can never be mistaken for a transaction signature.
 *
 * The message binds the account, the Supabase user id, the network and a timestamp, so a
 * captured proof cannot link the wallet to a different user or be replayed later.
 *
 * KEEP IN SYNC: this file is duplicated byte-for-byte at
 * supabase/functions/_shared/walletProof.ts (CI compares the two).
 */
import { Buffer } from 'buffer';
import { hash, Keypair, StrKey } from '@stellar/stellar-sdk/base';

export const WALLET_PROOF_MAX_AGE_MS = 5 * 60 * 1000;

const SEP53_PREFIX = 'Stellar Signed Message:\n';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export interface WalletLinkClaim {
  publicKey: string;
  userId: string;
  networkPassphrase: string;
  /** ISO 8601 UTC timestamp, e.g. new Date().toISOString(). */
  issuedAt: string;
}

export function walletLinkMessage(claim: WalletLinkClaim): string {
  return [
    'Aaroh: link this Stellar account to my profile',
    `Account: ${claim.publicKey}`,
    `User: ${claim.userId}`,
    `Network: ${claim.networkPassphrase}`,
    `Issued At: ${claim.issuedAt}`,
  ].join('\n');
}

/** SEP-53 message hash. */
export function sep53Hash(message: string): Buffer {
  return Buffer.from(hash(Buffer.from(SEP53_PREFIX + message, 'utf8')));
}

/** SEP-53 signature of an arbitrary message, base64 encoded. */
export function signMessage(keypair: Keypair, message: string): string {
  return Buffer.from(keypair.sign(sep53Hash(message))).toString('base64');
}

export function signWalletLink(keypair: Keypair, claim: WalletLinkClaim): string {
  if (keypair.publicKey() !== claim.publicKey) {
    throw new Error('The signing key does not match the account being linked.');
  }
  return signMessage(keypair, walletLinkMessage(claim));
}

/** Returns null when the proof is valid, otherwise a short machine-readable reason. */
export function verifyWalletLink(
  claim: WalletLinkClaim,
  signatureBase64: string,
  now: number = Date.now(),
): string | null {
  if (!StrKey.isValidEd25519PublicKey(claim.publicKey)) return 'invalid_public_key';
  if (!UUID.test(claim.userId)) return 'invalid_user';
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(claim.issuedAt)) {
    return 'invalid_timestamp';
  }
  const issuedAt = Date.parse(claim.issuedAt);
  if (!Number.isFinite(issuedAt) || Math.abs(now - issuedAt) > WALLET_PROOF_MAX_AGE_MS) {
    return 'expired';
  }
  if (!/^[A-Za-z0-9+/]{86}==$/.test(signatureBase64)) return 'invalid_signature';
  const signature = Buffer.from(signatureBase64, 'base64');
  const valid = Keypair.fromPublicKey(claim.publicKey).verify(
    sep53Hash(walletLinkMessage(claim)),
    signature,
  );
  return valid ? null : 'invalid_signature';
}
