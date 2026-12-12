/**
 * Stellar key derivation (SEP-5) — pure functions, no React Native APIs.
 *
 * SEP-5: BIP-39 mnemonic → seed → SLIP-10 ed25519 → path m/44'/148'/{account}'
 * https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0005.md
 */
import { Buffer } from 'buffer';
import { Keypair, StrKey } from '@stellar/stellar-sdk/base';
import { generateMnemonic, mnemonicToSeedSync, validateMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha512 } from '@noble/hashes/sha2.js';

const HARDENED = 0x80000000;
const ED25519_CURVE = new TextEncoder().encode('ed25519 seed');

export interface DerivedAccount {
  publicKey: string; // G...
  secret: string; // S...
}

/** 24-word mnemonic (256 bits of entropy). */
export function createMnemonic(): string {
  return generateMnemonic(wordlist, 256);
}

export function isValidMnemonic(mnemonic: string): boolean {
  return validateMnemonic(normalizeMnemonic(mnemonic), wordlist);
}

export function normalizeMnemonic(mnemonic: string): string {
  return mnemonic.trim().toLowerCase().split(/\s+/).join(' ');
}

/** SLIP-10 ed25519 derivation (hardened indexes only, as SEP-5 requires). */
function derivePath(seed: Uint8Array, indexes: number[]): Uint8Array {
  let I = hmac(sha512, ED25519_CURVE, seed);
  let key = I.slice(0, 32);
  let chainCode = I.slice(32);

  for (const index of indexes) {
    const data = new Uint8Array(1 + 32 + 4);
    data[0] = 0x00;
    data.set(key, 1);
    new DataView(data.buffer).setUint32(33, (index | HARDENED) >>> 0, false);
    I = hmac(sha512, chainCode, data);
    key = I.slice(0, 32);
    chainCode = I.slice(32);
  }
  return key;
}

/** Derive the Stellar account at m/44'/148'/{account}' from a BIP-39 mnemonic. */
export function deriveAccount(mnemonic: string, account = 0, passphrase = ''): DerivedAccount {
  const normalized = normalizeMnemonic(mnemonic);
  if (!validateMnemonic(normalized, wordlist)) {
    throw new Error('Invalid recovery phrase');
  }
  const seed = mnemonicToSeedSync(normalized, passphrase);
  const raw = derivePath(seed, [44, 148, account]);
  const keypair = Keypair.fromRawEd25519Seed(Buffer.from(raw));
  return { publicKey: keypair.publicKey(), secret: keypair.secret() };
}

export function isValidStellarAddress(address: string | null | undefined): boolean {
  return typeof address === 'string' && StrKey.isValidEd25519PublicKey(address.trim());
}

export function shortAddress(address: string): string {
  return address.length > 12 ? `${address.slice(0, 6)}...${address.slice(-6)}` : address;
}
