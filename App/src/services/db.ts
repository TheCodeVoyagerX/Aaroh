/**
 * Data access for the Aaroh Supabase project (schema: supabase/migrations).
 *
 * Every call needs a signed-in Supabase session (phone OTP). Row-level security limits each
 * user to their own profile, their own linked wallets, and transfers they sent or received.
 * Other users are only reachable through the exact-match directory (lookup_accounts).
 */
import { Buffer } from 'buffer';
import { FunctionsHttpError } from '@supabase/supabase-js';
import { supabase } from './supabase';
import { STELLAR_CONFIG } from '../constants/config';
import { signWalletLink } from './stellar/walletProof';
import type { StellarWallet } from './wallet';

export interface Profile {
  id: string;
  display_name: string | null;
  avatar_path: string | null;
  language: string;
  kyc_tier: number;
}

export interface LinkedAccount {
  public_key: string;
  aaroh_id: string;
  is_primary: boolean;
}

export interface DirectoryEntry {
  public_key: string;
  aaroh_id: string;
  display_name: string | null;
  avatar_path: string | null;
}

export interface TransferRow {
  id: string;
  user_id: string;
  reference: string;
  tx_hash: string;
  from_address: string;
  to_address: string;
  asset_code: string;
  asset_issuer: string | null;
  amount: string | number;
  note: string | null;
  recipient_name: string | null;
  status: 'pending' | 'success' | 'failed';
  failure_reason: string | null;
  submitted_at: string;
  confirmed_at: string | null;
  created_at: string;
}

export type NewTransfer = Pick<TransferRow, 'reference' | 'tx_hash' | 'from_address' | 'to_address'> & {
  amount: string;
  note?: string | null;
  recipient_name?: string | null;
  status: TransferRow['status'];
  failure_reason?: string | null;
  submitted_at?: string;
  confirmed_at?: string | null;
};

const AVATAR_BUCKET = 'avatars';
const AVATAR_TYPES: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

const clip = (value: string | null | undefined, max: number) =>
  value ? value.trim().slice(0, max) || null : null;

// ---------------------------------------------------------------------------
// Session
// ---------------------------------------------------------------------------

export async function currentUserId(): Promise<string | null> {
  const { data } = await supabase.auth.getSession();
  return data.session?.user.id ?? null;
}

// ---------------------------------------------------------------------------
// Profile
// ---------------------------------------------------------------------------

export async function getMyProfile(): Promise<Profile | null> {
  const userId = await currentUserId();
  if (!userId) return null;
  const { data, error } = await supabase
    .from('profiles')
    .select('id, display_name, avatar_path, language, kyc_tier')
    .eq('id', userId)
    .maybeSingle();
  if (error) {
    console.warn('getMyProfile failed:', error.message);
    return null;
  }
  return data;
}

export async function updateMyProfile(
  fields: Partial<Pick<Profile, 'display_name' | 'avatar_path' | 'language'>>,
): Promise<boolean> {
  const userId = await currentUserId();
  if (!userId) return false;
  const update = { ...fields };
  if ('display_name' in update) update.display_name = clip(update.display_name, 60);
  const { error } = await supabase.from('profiles').update(update).eq('id', userId);
  if (error) console.warn('updateMyProfile failed:', error.message);
  return !error;
}

export function avatarUrl(path: string | null | undefined): string | null {
  if (!path) return null;
  return supabase.storage.from(AVATAR_BUCKET).getPublicUrl(path).data.publicUrl;
}

/** Uploads a local image (file:// URI) as the user's avatar and returns its public URL. */
export async function uploadAvatarFromUri(uri: string): Promise<string | null> {
  const userId = await currentUserId();
  if (!userId) return null;

  const ext = (uri.split('?')[0].split('.').pop() || 'jpg').toLowerCase();
  const contentType = AVATAR_TYPES[ext];
  if (!contentType) {
    console.warn('Unsupported avatar format:', ext);
    return null;
  }

  try {
    const base64 = await fetch(uri)
      .then((res) => res.blob())
      .then(
        (blob) =>
          new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onloadend = () => resolve(String(reader.result).split(',')[1] ?? '');
            reader.onerror = reject;
            reader.readAsDataURL(blob);
          }),
      );
    const bytes = Buffer.from(base64, 'base64');
    const path = `${userId}/avatar-${Date.now()}.${ext === 'jpeg' ? 'jpg' : ext}`;

    const { error: uploadError } = await supabase.storage
      .from(AVATAR_BUCKET)
      .upload(path, bytes, { contentType, upsert: false });
    if (uploadError) {
      console.warn('Avatar upload failed:', uploadError.message);
      return null;
    }

    const previous = (await getMyProfile())?.avatar_path;
    if (!(await updateMyProfile({ avatar_path: path }))) return null;
    if (previous && previous !== path) {
      await supabase.storage.from(AVATAR_BUCKET).remove([previous]);
    }
    return avatarUrl(path);
  } catch (error) {
    console.warn('Avatar upload failed:', error);
    return null;
  }
}

// ---------------------------------------------------------------------------
// Wallet links
// ---------------------------------------------------------------------------

export async function getMyAccounts(): Promise<LinkedAccount[] | null> {
  if (!(await currentUserId())) return null;
  const { data, error } = await supabase
    .from('stellar_accounts')
    .select('public_key, aaroh_id, is_primary')
    .order('created_at', { ascending: true });
  if (error) {
    console.warn('getMyAccounts failed:', error.message);
    return null;
  }
  return data;
}

export type LinkResult =
  | { ok: true; aarohId: string }
  | { ok: false; error: string };

/** Proves control of the wallet (SEP-53 signature) and links it to the signed-in profile. */
export async function linkWallet(wallet: StellarWallet): Promise<LinkResult> {
  const userId = await currentUserId();
  if (!userId) return { ok: false, error: 'not_signed_in' };

  const claim = {
    publicKey: wallet.address,
    userId,
    networkPassphrase: STELLAR_CONFIG.NETWORK_PASSPHRASE,
    issuedAt: new Date().toISOString(),
  };
  const signature = signWalletLink(wallet.keypair, claim);

  const { data, error } = await supabase.functions.invoke('link-wallet', {
    body: { ...claim, signature },
  });
  if (error) {
    let reason = error.message;
    if (error instanceof FunctionsHttpError) {
      reason = (await error.context.json().catch(() => null))?.error ?? reason;
    }
    console.warn('linkWallet failed:', reason);
    return { ok: false, error: reason };
  }
  directoryCache.delete(wallet.address);
  return { ok: true, aarohId: data.aarohId };
}

/** Links the wallet if it is not linked yet. Safe to call before every payment. */
export async function ensureWalletLinked(wallet: StellarWallet): Promise<boolean> {
  const accounts = await getMyAccounts();
  if (!accounts) return false;
  if (accounts.some((a) => a.public_key === wallet.address)) return true;
  return (await linkWallet(wallet)).ok;
}

// ---------------------------------------------------------------------------
// Directory (exact match by Aaroh ID or public key)
// ---------------------------------------------------------------------------

const DIRECTORY_TTL_MS = 5 * 60 * 1000;
const directoryCache = new Map<string, { entry: DirectoryEntry | null; at: number }>();

export async function lookupAccounts(queries: string[]): Promise<Map<string, DirectoryEntry>> {
  const result = new Map<string, DirectoryEntry>();
  const now = Date.now();
  const missing: string[] = [];
  for (const q of new Set(queries.filter(Boolean))) {
    const cached = directoryCache.get(q);
    if (cached && now - cached.at < DIRECTORY_TTL_MS) {
      if (cached.entry) result.set(q, cached.entry);
    } else {
      missing.push(q);
    }
  }
  if (missing.length === 0 || !(await currentUserId())) return result;

  for (let i = 0; i < missing.length; i += 50) {
    const batch = missing.slice(i, i + 50);
    const { data, error } = await supabase.rpc('lookup_accounts', { p_queries: batch });
    if (error) {
      console.warn('lookup_accounts failed:', error.message);
      continue;
    }
    const rows = (data ?? []) as DirectoryEntry[];
    for (const q of batch) {
      const entry = rows.find((r) => r.public_key === q || r.aaroh_id === q.toLowerCase()) ?? null;
      directoryCache.set(q, { entry, at: now });
      if (entry) result.set(q, entry);
    }
  }
  return result;
}

export async function lookupAccount(query: string): Promise<DirectoryEntry | null> {
  return (await lookupAccounts([query])).get(query) ?? null;
}

// ---------------------------------------------------------------------------
// Transfers
// ---------------------------------------------------------------------------

export async function insertTransfer(transfer: NewTransfer): Promise<boolean> {
  if (!(await currentUserId())) return false;
  const { error } = await supabase.from('transfers').insert({
    reference: transfer.reference,
    tx_hash: transfer.tx_hash.toLowerCase(),
    from_address: transfer.from_address,
    to_address: transfer.to_address,
    asset_code: STELLAR_CONFIG.ASSET_CODE,
    asset_issuer: STELLAR_CONFIG.ASSET_ISSUER,
    amount: transfer.amount,
    note: clip(transfer.note, 140),
    recipient_name: clip(transfer.recipient_name, 60),
    status: transfer.status,
    failure_reason: clip(transfer.failure_reason, 200),
    submitted_at: transfer.submitted_at,
    confirmed_at: transfer.confirmed_at ?? null,
  });
  if (error) console.warn('insertTransfer failed:', error.message);
  return !error;
}

export async function listTransfers(limit = 100): Promise<TransferRow[] | null> {
  if (!(await currentUserId())) return null;
  const { data, error } = await supabase
    .from('transfers')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) {
    console.warn('listTransfers failed:', error.message);
    return null;
  }
  return data as TransferRow[];
}

export async function updateTransferStatus(
  txHash: string,
  status: TransferRow['status'],
  confirmedAt: string | null,
  failureReason?: string | null,
): Promise<void> {
  if (!(await currentUserId())) return;
  const { error } = await supabase
    .from('transfers')
    .update({ status, confirmed_at: confirmedAt, failure_reason: clip(failureReason, 200) })
    .eq('tx_hash', txHash.toLowerCase());
  if (error) console.warn('updateTransferStatus failed:', error.message);
}
