/**
 * Non-custodial Stellar wallet keystore.
 *
 * - Keys: BIP-39 24-word mnemonic → SEP-5 (m/44'/148'/0') ed25519 keypair.
 * - At rest: scrypt(PIN, salt) → AES-256-GCM encrypted vault in SecureStore (format v2).
 * - Legacy C-Pay vaults (XOR, format v1) are migrated on first successful unlock.
 *   The same mnemonic is kept; only the derived address changes (EVM → Stellar).
 * - The secret key never leaves the device. The sponsor service only receives signed transactions.
 */
import * as SecureStore from 'expo-secure-store';
import * as Crypto from 'expo-crypto';
import { Buffer } from 'buffer';
import { Keypair } from '@stellar/stellar-sdk/base';
import { scrypt } from '@noble/hashes/scrypt.js';
import { gcm } from '@noble/ciphers/aes.js';
import { createPinAttemptGate, WalletPinLockedError } from './pinAttempts';
import {
  createMnemonic,
  deriveAccount,
  isValidMnemonic,
  normalizeMnemonic,
} from './stellar/keys';

const WALLET_KEY = 'cryptopay_wallet';
const PIN_KEY = 'cryptopay_pin';
const SALT_KEY = 'cryptopay_pin_salt';
const ADDRESS_KEY = 'cryptopay_stellar_address';
const BIOMETRIC_BACKUP_KEY = 'cryptopay_biometric_backup';
const BIOMETRIC_BACKUP_FLAG = 'cryptopay_biometric_backup_exists';
const LEGACY_ENCRYPTION_KEY = 'cryptopay_encryption_key';
/** Address whose recovery phrase the user has proven they wrote down. */
const PHRASE_CONFIRMED_KEY = 'aaroh_phrase_confirmed_address';
const PIN_ATTEMPTS_KEY = 'aaroh_wallet_pin_attempts';
const pinAttemptGate = createPinAttemptGate({
  read: () => SecureStore.getItemAsync(PIN_ATTEMPTS_KEY),
  write: (value) => SecureStore.setItemAsync(PIN_ATTEMPTS_KEY, value),
  clear: () => SecureStore.deleteItemAsync(PIN_ATTEMPTS_KEY),
});

// scrypt cost: ~16 MiB memory. Tuned for low-end Android; revisit with device benchmarks.
const SCRYPT_PARAMS = { N: 2 ** 14, r: 8, p: 1, dkLen: 32 };

export interface StellarWallet {
  /** Public key (G...) */
  address: string;
  keypair: Keypair;
}

interface VaultV2 {
  v: 2;
  kdf: 'scrypt';
  N: number;
  r: number;
  p: number;
  salt: string; // base64
  nonce: string; // base64
  ct: string; // base64 (AES-256-GCM ciphertext + tag)
}

interface VaultPlaintext {
  mnemonic: string;
  secret: string; // S... (cached so unlock does not re-run BIP-39 PBKDF2)
}

// ---------------------------------------------------------------------------
// Encryption helpers
// ---------------------------------------------------------------------------

const toB64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');
const fromB64 = (b64: string) => new Uint8Array(Buffer.from(b64, 'base64'));

function deriveKey(pin: string, salt: Uint8Array, N = SCRYPT_PARAMS.N, r = SCRYPT_PARAMS.r, p = SCRYPT_PARAMS.p) {
  return scrypt(Buffer.from(pin, 'utf8'), salt, { N, r, p, dkLen: 32 });
}

function encryptVault(plain: VaultPlaintext, pin: string): string {
  const salt = Crypto.getRandomBytes(16);
  const nonce = Crypto.getRandomBytes(12);
  const key = deriveKey(pin, salt);
  const data = Buffer.from(JSON.stringify(plain), 'utf8');
  const ct = gcm(key, nonce).encrypt(data);
  const vault: VaultV2 = {
    v: 2,
    kdf: 'scrypt',
    N: SCRYPT_PARAMS.N,
    r: SCRYPT_PARAMS.r,
    p: SCRYPT_PARAMS.p,
    salt: toB64(salt),
    nonce: toB64(nonce),
    ct: toB64(ct),
  };
  return JSON.stringify(vault);
}

/** Throws if the PIN is wrong (GCM authentication fails). */
function decryptVault(serialized: string, pin: string): VaultPlaintext {
  const vault = JSON.parse(serialized) as VaultV2;
  if (vault.v !== 2) throw new Error('Unsupported wallet format');
  const key = deriveKey(pin, fromB64(vault.salt), vault.N, vault.r, vault.p);
  const plain = gcm(key, fromB64(vault.nonce)).decrypt(fromB64(vault.ct));
  return JSON.parse(Buffer.from(plain).toString('utf8')) as VaultPlaintext;
}

function isV2(serialized: string): boolean {
  return serialized.trimStart().startsWith('{');
}

// ---------------------------------------------------------------------------
// Legacy (C-Pay v1) support — read-only, used once for migration
// ---------------------------------------------------------------------------

async function legacyHashPin(pin: string): Promise<string | null> {
  const salt = await SecureStore.getItemAsync(SALT_KEY);
  if (!salt) return null;
  return Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, salt + pin + salt);
}

async function legacyDecryptMnemonic(encrypted: string, pin: string): Promise<string> {
  const pinHash = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, pin);
  const text = Buffer.from(encrypted, 'base64').toString('utf-8');
  let result = '';
  for (let i = 0; i < text.length; i++) {
    result += String.fromCharCode(text.charCodeAt(i) ^ pinHash.charCodeAt(i % pinHash.length));
  }
  return result;
}

/** Verify the PIN against a legacy vault and migrate it to v2. Returns the plaintext or null. */
async function migrateLegacyVault(encrypted: string, pin: string): Promise<VaultPlaintext | null> {
  const storedHash = await SecureStore.getItemAsync(PIN_KEY);
  const pinHash = await legacyHashPin(pin);
  if (!storedHash || !pinHash || storedHash !== pinHash) return null;

  const mnemonic = normalizeMnemonic(await legacyDecryptMnemonic(encrypted, pin));
  if (!isValidMnemonic(mnemonic)) return null;

  const account = deriveAccount(mnemonic);
  const plain: VaultPlaintext = { mnemonic, secret: account.secret };
  await persistVault(plain, pin, account.publicKey);
  console.log('Wallet migrated to Stellar keystore (v2)');
  return plain;
}

// ---------------------------------------------------------------------------
// Storage
// ---------------------------------------------------------------------------

async function persistVault(plain: VaultPlaintext, pin: string, address: string) {
  const encrypted = encryptVault(plain, pin);
  await SecureStore.setItemAsync(ADDRESS_KEY, address);
  await SecureStore.setItemAsync(WALLET_KEY, encrypted);
  // v2 does not use a separate PIN hash or salt; the vault itself verifies the PIN.
  await SecureStore.deleteItemAsync(PIN_KEY);
  await SecureStore.deleteItemAsync(SALT_KEY);
  await SecureStore.deleteItemAsync(LEGACY_ENCRYPTION_KEY);
}

async function storeBiometricBackup(mnemonic: string) {
  try {
    await SecureStore.setItemAsync(BIOMETRIC_BACKUP_KEY, mnemonic, {
      requireAuthentication: true,
      authenticationPrompt: 'Protect your wallet backup',
    });
    await SecureStore.setItemAsync(BIOMETRIC_BACKUP_FLAG, '1');
  } catch (error) {
    // No biometrics enrolled: the user must back up the recovery phrase manually.
    await SecureStore.deleteItemAsync(BIOMETRIC_BACKUP_FLAG).catch(() => undefined);
    console.warn('Biometric backup not available on this device');
  }
}

async function unlock(pin: string): Promise<VaultPlaintext | null> {
  const stored = await SecureStore.getItemAsync(WALLET_KEY);
  if (!stored) return null;
  return pinAttemptGate.verify(async () => {
    if (!isV2(stored)) return migrateLegacyVault(stored, pin);
    try {
      return decryptVault(stored, pin);
    } catch {
      return null; // wrong PIN
    }
  });
}

function toWallet(plain: VaultPlaintext): StellarWallet {
  const keypair = Keypair.fromSecret(plain.secret);
  return { address: keypair.publicKey(), keypair };
}

// ---------------------------------------------------------------------------
// Public API (kept compatible with the existing screens)
// ---------------------------------------------------------------------------

/** Create a new wallet, encrypt it with the PIN, and return the Stellar address (G...). */
export async function createWallet(pin: string): Promise<string> {
  return pinAttemptGate.exclusive(async () => {
    if (await SecureStore.getItemAsync(WALLET_KEY)) throw new WalletMismatchError();
    const mnemonic = createMnemonic();
    const account = deriveAccount(mnemonic);
    await SecureStore.deleteItemAsync(PIN_ATTEMPTS_KEY);
    await persistVault({ mnemonic, secret: account.secret }, pin, account.publicKey);
    await storeBiometricBackup(mnemonic);
    return account.publicKey;
  });
}

/** Unlock the wallet with the PIN. Returns null if the PIN is wrong or no wallet exists. */
export async function getWallet(pin: string): Promise<StellarWallet | null> {
  try {
    const plain = await pinAttemptGate.exclusive(() => unlock(pin));
    return plain ? toWallet(plain) : null;
  } catch (error) {
    if (error instanceof WalletPinLockedError) throw error;
    console.error('Error unlocking wallet:', error);
    return null;
  }
}

/** Recovery phrase for the backup screen (requires the PIN). */
export async function getRecoveryPhrase(pin: string): Promise<string | null> {
  const plain = await pinAttemptGate.exclusive(() => unlock(pin));
  return plain?.mnemonic ?? null;
}

/** Records that the user passed the backup check for the wallet on this device. */
export async function confirmPhraseBackup(expectedAddress: string): Promise<void> {
  const address = await getStoredAddress();
  if (address !== expectedAddress) throw new WalletMismatchError();
  await SecureStore.setItemAsync(PHRASE_CONFIRMED_KEY, address);
}

/** True only if the phrase of the wallet currently on this device was confirmed. */
export async function isPhraseBackedUp(): Promise<boolean> {
  const [confirmed, address] = await Promise.all([
    SecureStore.getItemAsync(PHRASE_CONFIRMED_KEY),
    getStoredAddress(),
  ]);
  return !!address && confirmed === address;
}

/** Stellar address without unlocking (stored in plain; it is public information). */
export async function getStoredAddress(): Promise<string | null> {
  return SecureStore.getItemAsync(ADDRESS_KEY);
}

export async function hasWallet(): Promise<boolean> {
  try {
    return !!(await SecureStore.getItemAsync(WALLET_KEY));
  } catch (error) {
    console.error('Error checking wallet:', error);
    return false;
  }
}

export async function verifyPin(pin: string): Promise<boolean> {
  return (await pinAttemptGate.exclusive(() => unlock(pin))) !== null;
}

/** Re-encrypt the vault with a new PIN. */
export async function changeWalletPin(oldPin: string, newPin: string): Promise<void> {
  await pinAttemptGate.exclusive(async () => {
    const plain = await unlock(oldPin);
    if (!plain) throw new Error('Invalid current PIN');
    await persistVault(plain, newPin, toWallet(plain).address);
  });
}

export async function clearWallet(): Promise<void> {
  await pinAttemptGate.exclusive(async () => {
    for (const key of [
      WALLET_KEY,
      PIN_KEY,
      SALT_KEY,
      ADDRESS_KEY,
      LEGACY_ENCRYPTION_KEY,
      BIOMETRIC_BACKUP_KEY,
      BIOMETRIC_BACKUP_FLAG,
      PHRASE_CONFIRMED_KEY,
      PIN_ATTEMPTS_KEY,
    ]) {
      await SecureStore.deleteItemAsync(key);
    }
  });
}

/** Read the biometric-protected mnemonic (triggers Face ID / fingerprint). */
export async function recoverWalletWithBiometric(): Promise<string | null> {
  try {
    const mnemonic = await SecureStore.getItemAsync(BIOMETRIC_BACKUP_KEY, {
      requireAuthentication: true,
      authenticationPrompt: 'Unlock wallet to reset PIN',
    });
    return mnemonic ? normalizeMnemonic(mnemonic) : null;
  } catch (error: any) {
    const message: string = error?.message ?? '';
    if (message.toLowerCase().includes('cancel')) throw new Error('Authentication cancelled');
    throw new Error('Biometric authentication failed. Please try again.');
  }
}

/** Checks a flag only, so it does not trigger a biometric prompt. */
export async function hasBiometricBackup(): Promise<boolean> {
  return (await SecureStore.getItemAsync(BIOMETRIC_BACKUP_FLAG)) === '1';
}

/** The phrase belongs to a different wallet than the one stored on this device. */
export class WalletMismatchError extends Error {
  constructor() {
    super('This recovery phrase belongs to a different wallet than the one on this device.');
  }
}

/**
 * Restore from a recovery phrase with a new PIN. Returns the unlocked wallet.
 * Never replaces a wallet on this device with a different one: that could destroy the only
 * copy of its key.
 */
export async function restoreWallet(
  mnemonic: string,
  newPin: string,
  verifyAccount?: (wallet: StellarWallet) => Promise<void>,
): Promise<StellarWallet> {
  const normalized = normalizeMnemonic(mnemonic);
  if (!isValidMnemonic(normalized)) throw new Error('Invalid recovery phrase');
  const account = deriveAccount(normalized);

  const plain: VaultPlaintext = { mnemonic: normalized, secret: account.secret };
  const wallet = toWallet(plain);
  return pinAttemptGate.exclusive(async () => {
    const existing = await getStoredAddress();
    if (existing ? existing !== account.publicKey : await SecureStore.getItemAsync(WALLET_KEY)) {
      throw new WalletMismatchError();
    }

    await verifyAccount?.(wallet);
    await SecureStore.deleteItemAsync(PIN_ATTEMPTS_KEY);
    await persistVault(plain, newPin, account.publicKey);
    await storeBiometricBackup(normalized);
    return wallet;
  });
}
