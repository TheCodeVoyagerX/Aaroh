import { isValidStellarAddress } from './stellar/keys';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { insertTransfer, listTransfers, lookupAccount, lookupAccounts, updateTransferStatus, type TransferRow } from './db';
import { verifyPayment } from './blockchain';
import EventEmitter from 'eventemitter3';

// Event emitter for real-time updates
export const storageEvents = new EventEmitter();

export interface Transaction {
  id?: string;
  transaction_id?: string; // Unique readable ID like TXN-XXXXXXXX
  user_id?: string;
  tx_hash: string;
  to_address: string;
  from_address?: string;
  amount: string;
  status: 'pending' | 'success' | 'failed';
  note?: string; // Optional payment note
  sender_name?: string; // Name of the person who sent the payment
  recipient_name?: string; // Name of recipient (person or business)
  created_at?: string;
  submitted_at?: string; // When user clicked "Pay"
  confirmed_at?: string; // When blockchain confirmed
  failure_reason?: string; // User-friendly error message
}

/**
 * Generate a unique transaction ID like TXN-XXXXXXXX
 */
export function generateTransactionId(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let result = 'TXN-';
  for (let i = 0; i < 8; i++) {
    result += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return result;
}

// Offline-first: transactions are cached in AsyncStorage and synced with Supabase.
// Rows written by someone else (incoming payments) are shown only after Horizon confirms them.

const VERIFIED_KEY = 'verified_incoming_tx';

export async function getUserDisplayName(walletAddress: string): Promise<string | null> {
  if (!isValidStellarAddress(walletAddress)) return null;
  try {
    return (await lookupAccount(walletAddress))?.display_name ?? null;
  } catch (error) {
    console.log('Error fetching user display name:', error);
    return null;
  }
}

function fromRow(row: TransferRow): Transaction {
  return {
    id: row.id,
    transaction_id: row.reference,
    user_id: row.user_id,
    tx_hash: row.tx_hash,
    from_address: row.from_address,
    to_address: row.to_address,
    amount: String(row.amount),
    status: row.status,
    note: row.note ?? undefined,
    recipient_name: row.recipient_name ?? undefined,
    created_at: row.created_at,
    submitted_at: row.submitted_at,
    confirmed_at: row.confirmed_at ?? undefined,
    failure_reason: row.failure_reason ?? undefined,
  };
}

async function loadVerified(): Promise<Set<string>> {
  const raw = await AsyncStorage.getItem(VERIFIED_KEY);
  return new Set(raw ? (JSON.parse(raw) as string[]) : []);
}

/** Keeps incoming rows that match a successful on-chain payment; drops the rest. */
async function verifiedIncoming(rows: TransferRow[]): Promise<Transaction[]> {
  if (rows.length === 0) return [];
  const verified = await loadVerified();
  const kept: Transaction[] = [];
  let changed = false;
  for (const row of rows) {
    const key = `${row.tx_hash}:${row.to_address}`;
    if (!verified.has(key)) {
      const check = await verifyPayment(row).catch(() => 'pending' as const);
      if (check !== 'verified') continue;
      verified.add(key);
      changed = true;
    }
    kept.push({ ...fromRow(row), status: 'success' });
  }
  if (changed) await AsyncStorage.setItem(VERIFIED_KEY, JSON.stringify([...verified].slice(-500)));

  const names = await lookupAccounts(kept.map((t) => t.from_address ?? ''));
  return kept.map((t) => ({ ...t, sender_name: names.get(t.from_address ?? '')?.display_name ?? undefined }));
}

export async function saveTransaction(tx: Transaction): Promise<void> {
  try {
    const existing = await AsyncStorage.getItem('transactions');
    const txs = existing ? JSON.parse(existing) : [];

    const txWithTime = {
      ...tx,
      created_at: tx.created_at || new Date().toISOString(),
      id: tx.id || tx.tx_hash,
      transaction_id: tx.transaction_id || generateTransactionId(),
    };

    txs.unshift(txWithTime);
    await AsyncStorage.setItem('transactions', JSON.stringify(txs));

    // Cloud copy (requires a session and a linked sender wallet; RLS enforces both).
    if (tx.from_address) {
      await insertTransfer({
        reference: txWithTime.transaction_id,
        tx_hash: tx.tx_hash,
        from_address: tx.from_address,
        to_address: tx.to_address,
        amount: tx.amount,
        note: tx.note,
        recipient_name: tx.recipient_name,
        status: tx.status,
        failure_reason: tx.failure_reason,
        submitted_at: tx.submitted_at || txWithTime.created_at,
        confirmed_at: tx.confirmed_at,
      }).catch((error) => console.log('Supabase sync skipped:', error));
    }

    storageEvents.emit('transactionSaved', txWithTime);
  } catch (error) {
    console.error('Error saving transaction:', error);
    throw error;
  }
}

export async function getTransactions(): Promise<Transaction[]> {
  try {
    const local = await AsyncStorage.getItem('transactions');
    const storedTransactions: Transaction[] = local ? JSON.parse(local) : [];
    // Legacy Polygon history remains in storage but cannot be displayed as USDC.
    const isStellarTransaction = (tx: Transaction) =>
      isValidStellarAddress(tx.from_address) && isValidStellarAddress(tx.to_address);
    const localTxs = storedTransactions.filter(isStellarTransaction);

    try {
      const walletAddress = await AsyncStorage.getItem('wallet_address');
      const rows = walletAddress ? await listTransfers(100) : null;
      if (!walletAddress || !rows) return localTxs;

      const own = rows.filter((r) => r.from_address === walletAddress).map(fromRow);
      const incoming = await verifiedIncoming(
        rows.filter((r) => r.to_address === walletAddress && r.from_address !== walletAddress),
      );

      const merged = [...own, ...incoming];
      const seen = new Set(merged.map((t) => `${t.tx_hash}:${t.to_address}`));
      for (const tx of localTxs) {
        if (!seen.has(`${tx.tx_hash}:${tx.to_address}`)) merged.push(tx);
      }
      merged.sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());

      await AsyncStorage.setItem(
        'transactions',
        JSON.stringify([...merged, ...storedTransactions.filter((tx) => !isStellarTransaction(tx))]),
      );
      return merged;
    } catch (supabaseError) {
      console.log('Supabase fetch skipped (using local data):', supabaseError);
    }

    return localTxs;
  } catch (error) {
    console.error('Error getting transactions:', error);
    return [];
  }
}

/** Local cache only (no network). Used by the status poller. */
export async function getCachedTransactions(): Promise<Transaction[]> {
  const local = await AsyncStorage.getItem('transactions');
  return local ? (JSON.parse(local) as Transaction[]) : [];
}

/** Records the on-chain outcome of one of the user's own payments. */
export async function updateTransactionStatus(
  txHash: string,
  status: Transaction['status'],
  failureReason?: string,
): Promise<void> {
  try {
    const confirmedAt = status === 'success' ? new Date().toISOString() : undefined;
    const txs = await getCachedTransactions();
    const updated = txs.map((tx) =>
      tx.tx_hash === txHash
        ? { ...tx, status, confirmed_at: confirmedAt ?? tx.confirmed_at, failure_reason: failureReason }
        : tx,
    );
    await AsyncStorage.setItem('transactions', JSON.stringify(updated));
    await updateTransferStatus(txHash, status, confirmedAt ?? null, failureReason);
    storageEvents.emit('transactionSaved', updated.find((tx) => tx.tx_hash === txHash));
  } catch (error) {
    console.error('Error updating transaction status:', error);
  }
}
