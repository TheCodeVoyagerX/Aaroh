import AsyncStorage from '@react-native-async-storage/async-storage';
import { getMyAccounts, lookupAccount } from '../services/db';
import { isValidStellarAddress } from '../services/stellar/keys';

/**
 * Aaroh ID: a short public payment handle derived from the Stellar public key
 * ("aaroh-" + characters 2–13 of the key, lowercased). The database derives the same value
 * (stellar_accounts.aaroh_id), so it cannot be chosen, spoofed or squatted.
 */
export function generateAarohId(walletAddress: string): string {
  return `aaroh-${walletAddress.slice(1, 13).toLowerCase()}`;
}

export function isValidAarohId(id: string): boolean {
  return /^aaroh-[a-z2-7]{12}$/i.test(id);
}

/** The Aaroh ID of a wallet, if that wallet is linked to an Aaroh profile. */
export async function getAarohIdByWallet(walletAddress: string): Promise<string | null> {
  if (!isValidStellarAddress(walletAddress)) return null;
  const entry = await lookupAccount(walletAddress);
  return entry && entry.aaroh_id === generateAarohId(walletAddress) ? entry.aaroh_id : null;
}

export async function getCurrentUserAarohId(): Promise<string | null> {
  const address = await AsyncStorage.getItem('wallet_address');
  if (!address) return null;
  const accounts = await getMyAccounts();
  return accounts?.find((a) => a.public_key === address)?.aaroh_id ?? null;
}

export async function getWalletAddressFromAarohId(id: string): Promise<string | null> {
  if (!isValidAarohId(id)) return null;
  const entry = await lookupAccount(id.toLowerCase());
  return entry &&
    isValidStellarAddress(entry.public_key) &&
    generateAarohId(entry.public_key) === id.toLowerCase()
    ? entry.public_key
    : null;
}
