import { isValidStellarAddress } from './stellar/keys';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from './supabase';
import EventEmitter from 'eventemitter3';
import { generateAarohId } from '../utils/aarohId';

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
  // Phase 2: Invisible Rail - Two-tier status system
  internal_status?: 'processing' | 'submitted' | 'confirmed' | 'failed';
  user_visible_status?: 'success' | 'failed';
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

// Hybrid storage: Local (AsyncStorage) + Cloud (Supabase)
// Works offline, syncs when online

// Helper function to get user's display name from Supabase by wallet address
export async function getUserDisplayName(walletAddress: string): Promise<string | null> {
  try {
    const { data, error } = await supabase
      .from('users')
      .select('display_name')
      .eq('wallet_address', walletAddress)
      .single();

    if (data && !error) {
      return data.display_name;
    }
    return null;
  } catch (error) {
    console.log('Error fetching user display name:', error);
    return null;
  }
}

// Helper function to get or create user in Supabase
async function getOrCreateUser(walletAddress: string, phoneNumber?: string, displayName?: string): Promise<string | null> {
  try {
    // Check if user exists
    const { data: existingUser, error: fetchError } = await supabase
      .from('users')
      .select('id')
      .eq('wallet_address', walletAddress)
      .single();

    if (existingUser && !fetchError) {
      return existingUser.id;
    }

    // Create new user
    const aarohId = phoneNumber && walletAddress ? generateAarohId(walletAddress) : null;
    
    const { data: newUser, error: insertError } = await supabase
      .from('users')
      .insert({
        wallet_address: walletAddress,
        phone_number: phoneNumber || null,
        display_name: displayName || null,
        cpay_id: aarohId, // Save Aaroh ID to database
      })
      .select('id')
      .single();

    if (newUser && !insertError) {
      console.log('✅ User created in Supabase:', newUser.id);
      return newUser.id;
    }

    console.log('Error creating user:', insertError?.message);
    return null;
  } catch (error) {
    console.log('Error in getOrCreateUser:', error);
    return null;
  }
}

export async function saveTransaction(tx: Transaction): Promise<void> {
  try {
    // Save locally first (offline-first approach)
    const existing = await AsyncStorage.getItem('transactions');
    const txs = existing ? JSON.parse(existing) : [];
    
    // Add timestamp and transaction_id if not present
    const txWithTime = {
      ...tx,
      created_at: tx.created_at || new Date().toISOString(),
      id: tx.id || tx.tx_hash,
      transaction_id: tx.transaction_id || generateTransactionId(),
    };
    
    txs.unshift(txWithTime);
    await AsyncStorage.setItem('transactions', JSON.stringify(txs));
    
    console.log('✅ Transaction saved locally:', txWithTime.tx_hash);

    // Sync to Supabase (cloud backup) - non-blocking
    try {
      // Get user_id from wallet address
      let userId: string | null = null;
      
      if (tx.from_address) {
        // Get phone number and display name from AsyncStorage if available
        const phoneNumber = await AsyncStorage.getItem('user_phone');
        const displayName = await AsyncStorage.getItem('user_name');
        
        userId = await getOrCreateUser(tx.from_address, phoneNumber || undefined, displayName || undefined);
      }

      // Generate transaction_id if not present
      const transactionId = tx.transaction_id || generateTransactionId();

      // Get sender's display name from users table in database
      let senderName = tx.sender_name || null;
      if (!senderName && tx.from_address) {
        senderName = await getUserDisplayName(tx.from_address);
      }
      // Fallback to AsyncStorage if not found in database
      if (!senderName) {
        senderName = await AsyncStorage.getItem('user_name');
      }

      const { data, error } = await supabase.from('transactions').insert({
        user_id: userId,
        transaction_id: transactionId,
        tx_hash: tx.tx_hash,
        to_address: tx.to_address,
        from_address: tx.from_address || '',
        amount: tx.amount,
        status: tx.status,
        internal_status: tx.internal_status || 'processing',
        user_visible_status: tx.user_visible_status || 'success',
        note: tx.note || null,
        sender_name: senderName || null,
        recipient_name: tx.recipient_name || null,
        // Use current timestamp - Supabase will store in UTC
        created_at: new Date().toISOString(),
        submitted_at: tx.submitted_at || new Date().toISOString(),
        confirmed_at: tx.confirmed_at,
        failure_reason: tx.failure_reason,
      }).select();

      if (error) {
        console.error('❌ Supabase sync error:', error);
        console.error('Error details:', JSON.stringify(error, null, 2));
      } else {
        console.log('✅ Transaction synced to Supabase:', data);
      }
    } catch (syncError) {
      console.log('Supabase sync skipped:', syncError);
    }
    
    // Emit event for real-time UI updates
    storageEvents.emit('transactionSaved', txWithTime);
    console.log('📡 Emitted transactionSaved event');
  } catch (error) {
    console.error('Error saving transaction:', error);
    throw error;
  }
}

export async function getTransactions(): Promise<Transaction[]> {
  try {
    // Get from local storage first (always available)
    const local = await AsyncStorage.getItem('transactions');
    const storedTransactions: Transaction[] = local ? JSON.parse(local) : [];
    // Legacy Polygon history remains in storage but cannot be displayed as USDC.
    const isStellarTransaction = (tx: Transaction) =>
      isValidStellarAddress(tx.from_address) && isValidStellarAddress(tx.to_address);
    const localTxs = storedTransactions.filter(isStellarTransaction);
    
    console.log(`📦 Loaded ${localTxs.length} transactions from local storage`);

    // Try to sync with Supabase in background (non-blocking)
    try {
      const walletAddress = await AsyncStorage.getItem('wallet_address');
      
      if (!walletAddress) {
        console.log('No wallet address found, using local data only');
        return localTxs;
      }

      // Fetch transactions from Supabase (both sent and received)
      const { data, error } = await supabase
        .from('transactions')
        .select('*')
        .or(`from_address.eq.${walletAddress},to_address.eq.${walletAddress}`)
        .order('created_at', { ascending: false })
        .limit(100);

      if (data && !error && data.length > 0) {
        console.log(`☁️ Loaded ${data.length} transactions from Supabase`);
        
        // Merge local and cloud data (remove duplicates by tx_hash)
        const mergedTxs = [...data];
        const txHashes = new Set(data.map(tx => tx.tx_hash));
        
        localTxs.forEach((localTx: Transaction) => {
          if (!txHashes.has(localTx.tx_hash)) {
            mergedTxs.push(localTx);
          }
        });
        
        // Sort by created_at
        mergedTxs.sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());
        
        // Update local cache with merged data
        await AsyncStorage.setItem('transactions', JSON.stringify([...mergedTxs, ...storedTransactions.filter(tx => !isStellarTransaction(tx))]));
        return mergedTxs;
      }
    } catch (supabaseError) {
      console.log('Supabase fetch skipped (using local data):', supabaseError);
    }

    // Return local data
    return localTxs;
  } catch (error) {
    console.error('Error getting transactions:', error);
    return [];
  }
}

export async function updateTransactionStatus(
  txHash: string,
  status: 'pending' | 'success' | 'failed',
  internalStatus?: 'processing' | 'submitted' | 'confirmed' | 'failed',
  confirmedAt?: string,
  failureReason?: string
): Promise<void> {
  try {
    // Update locally
    const existing = await AsyncStorage.getItem('transactions');
    if (existing) {
      const txs = JSON.parse(existing);
      const updated = txs.map((tx: Transaction) =>
        tx.tx_hash === txHash
          ? {
              ...tx,
              status,
              internal_status: internalStatus || status,
              user_visible_status: status,
              confirmed_at: confirmedAt || (status === 'success' ? new Date().toISOString() : tx.confirmed_at),
              failure_reason: failureReason,
            }
          : tx
      );
      await AsyncStorage.setItem('transactions', JSON.stringify(updated));
    }

    // Update in Supabase (triggers Realtime!)
    await supabase
      .from('transactions')
      .update({
        status,
        internal_status: internalStatus || status,
        user_visible_status: status,
        confirmed_at: confirmedAt || (status === 'success' ? new Date().toISOString() : null),
        failure_reason: failureReason,
      })
      .eq('tx_hash', txHash);
  } catch (error) {
    console.error('Error updating transaction status:', error);
  }
}
