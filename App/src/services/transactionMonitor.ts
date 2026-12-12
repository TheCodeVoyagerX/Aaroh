import { getTransactionStatus } from './blockchain';
import { updateTransactionStatus, getTransactions } from './storage';

/**
 * Background service to poll pending transactions and update their status
 * This runs independently and updates Supabase, which triggers real-time updates
 */

let isPolling = false;
let pollingInterval: NodeJS.Timeout | null = null;

/**
 * Check status of a single transaction and update if confirmed
 * Phase 2: Updated to handle internal_status and user_visible_status
 */
export async function checkTransactionStatus(txHash: string): Promise<void> {
  try {
    console.log(`🔍 Checking status for tx: ${txHash.slice(0, 10)}...`);
    
    const status = await getTransactionStatus(txHash);
    
    if (status === 'success') {
      console.log(`✅ Transaction ${txHash.slice(0, 10)}... confirmed`);
      await updateTransactionStatus(
        txHash,
        'success',
        'confirmed',
        new Date().toISOString()
      );
    } else if (status === 'failed') {
      console.log(`❌ Transaction ${txHash.slice(0, 10)}... failed`);
      await updateTransactionStatus(
        txHash,
        'failed',
        'failed',
        undefined,
        'Transaction failed on blockchain'
      );
    } else if (status === 'pending') {
      console.log(`⏳ Transaction ${txHash.slice(0, 10)}... still pending`);
    }
  } catch (error) {
    console.error('Error checking transaction status:', error);
  }
}

/**
 * Poll all pending transactions and update their status
 */
export async function pollPendingTransactions(): Promise<void> {
  try {
    const transactions = await getTransactions();
    const pendingTxs = transactions.filter(tx => tx.status === 'pending');
    
    if (pendingTxs.length === 0) {
      console.log('✨ No pending transactions to poll');
      return;
    }
    
    console.log(`🔄 Polling ${pendingTxs.length} pending transaction(s)...`);
    
    // Check each pending transaction
    for (const tx of pendingTxs) {
      await checkTransactionStatus(tx.tx_hash);
    }
  } catch (error) {
    console.error('Error polling pending transactions:', error);
  }
}

/**
 * Start automatic polling of pending transactions
 * Polls every 10 seconds by default
 */
export function startTransactionPolling(intervalMs: number = 10000): void {
  if (isPolling) {
    console.log('⚠️ Transaction polling already running');
    return;
  }
  
  console.log(`🚀 Starting transaction polling (every ${intervalMs / 1000}s)...`);
  isPolling = true;
  
  // Poll immediately
  pollPendingTransactions();
  
  // Then poll at intervals
  pollingInterval = setInterval(() => {
    pollPendingTransactions();
  }, intervalMs);
}

/**
 * Stop automatic polling
 */
export function stopTransactionPolling(): void {
  if (!isPolling) {
    return;
  }
  
  console.log('🛑 Stopping transaction polling...');
  isPolling = false;
  
  if (pollingInterval) {
    clearInterval(pollingInterval);
    pollingInterval = null;
  }
}

/**
 * Wait for a specific transaction to be confirmed
 * Returns the final status
 * Phase 2: Updated to handle new status fields
 */
export async function waitForTransactionConfirmation(
  txHash: string,
  maxAttempts: number = 60,
  intervalMs: number = 5000
): Promise<'success' | 'failed' | 'timeout'> {
  console.log(`⏰ Waiting for transaction ${txHash.slice(0, 10)}... to confirm`);
  
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const status = await getTransactionStatus(txHash);
    
    if (status === 'success') {
      console.log(`✅ Transaction confirmed after ${attempt} attempt(s)`);
      await updateTransactionStatus(
        txHash,
        'success',
        'confirmed',
        new Date().toISOString()
      );
      return 'success';
    } else if (status === 'failed') {
      console.log(`❌ Transaction failed after ${attempt} attempt(s)`);
      await updateTransactionStatus(
        txHash,
        'failed',
        'failed',
        undefined,
        'Transaction failed on blockchain'
      );
      return 'failed';
    }
    
    // Wait before next attempt
    await new Promise(resolve => setTimeout(resolve, intervalMs));
  }
  
  // Timeout
  console.log(`⏰ Transaction ${txHash.slice(0, 10)}... timed out`);
  return 'timeout';
}

export async function monitorTransaction(txHash: string): Promise<void> {
  await waitForTransactionConfirmation(txHash, 12, 5000);
}
