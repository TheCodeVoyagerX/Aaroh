import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../services/supabase';
import { isValidStellarAddress } from '../services/stellar/keys';

export function generateAarohId(walletAddress: string): string {
  return `aaroh-${walletAddress.slice(1, 13).toLowerCase()}`;
}

export function isValidAarohId(id: string): boolean {
  return /^(aaroh|taara)-[a-z2-7]{12}$/i.test(id);
}

function canonicalAarohId(id: string): string {
  return id.toLowerCase().replace(/^taara-/, 'aaroh-');
}

export async function getAarohIdByWallet(walletAddress: string) {
  if (!isValidStellarAddress(walletAddress)) return null;
  const { data } = await supabase.from('users')
    .select('cpay_id')
    .eq('wallet_address', walletAddress)
    .maybeSingle();
  const storedId = data?.cpay_id;
  const canonicalId = generateAarohId(walletAddress);
  return typeof storedId === 'string' && canonicalAarohId(storedId) === canonicalId
    ? canonicalId
    : null;
}

export async function getCurrentUserAarohId() {
  const address = await AsyncStorage.getItem('wallet_address');
  return address ? getAarohIdByWallet(address) : null;
}

export async function getWalletAddressFromAarohId(id: string): Promise<string | null> {
  if (!isValidAarohId(id)) return null;
  const canonicalId = canonicalAarohId(id);
  const legacyId = canonicalId.replace(/^aaroh-/, 'taara-');
  const { data } = await supabase.from('users')
    .select('wallet_address')
    .in('cpay_id', [canonicalId, legacyId]);
  const candidates = (data ?? []).filter(({ wallet_address }) =>
    isValidStellarAddress(wallet_address) && generateAarohId(wallet_address) === canonicalId);
  return candidates.length === 1 ? candidates[0].wallet_address : null;
}
