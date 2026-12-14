/**
 * Settles the user's own pending payments from the Stellar network.
 *
 * A payment is "pending" only when it was submitted but Horizon did not confirm it in time.
 * The poller reads the local cache (no Supabase round trip), asks Horizon for each pending
 * hash, and records the final outcome locally and in Supabase.
 */
import { getTransactionStatus } from './blockchain';
import { getCachedTransactions, updateTransactionStatus } from './storage';

const FAILED_ON_CHAIN = 'The Stellar network rejected this payment.';
const EXPIRED = 'This payment expired before the network accepted it. No funds were sent.';
// Payments are built with a 60 s time bound (blockchain.ts), so after this age a payment
// Horizon has never seen can no longer be included in a ledger.
const EXPIRY_MS = 5 * 60 * 1000;

let pollingInterval: ReturnType<typeof setInterval> | null = null;
let pollInFlight = false;

/** Checks one transaction and records a final status. Returns the network status. */
export async function checkTransactionStatus(txHash: string): Promise<'success' | 'failed' | 'pending'> {
  const status = await getTransactionStatus(txHash);
  if (status !== 'pending') {
    await updateTransactionStatus(txHash, status, status === 'failed' ? FAILED_ON_CHAIN : undefined);
  }
  return status;
}

export async function pollPendingTransactions(): Promise<void> {
  if (pollInFlight) return;
  pollInFlight = true;
  try {
    const pending = (await getCachedTransactions()).filter((tx) => tx.status === 'pending' && tx.tx_hash);
    for (const tx of pending) {
      const status = await checkTransactionStatus(tx.tx_hash).catch((error) => {
        console.warn('Status check failed:', error);
        return null;
      });
      const submittedAt = Date.parse(tx.submitted_at || tx.created_at || '');
      if (status === 'pending' && Number.isFinite(submittedAt) && Date.now() - submittedAt > EXPIRY_MS) {
        await updateTransactionStatus(tx.tx_hash, 'failed', EXPIRED);
      }
    }
  } catch (error) {
    console.warn('Pending transaction poll failed:', error);
  } finally {
    pollInFlight = false;
  }
}

export function startTransactionPolling(intervalMs = 15000): void {
  if (pollingInterval) return;
  pollPendingTransactions();
  pollingInterval = setInterval(pollPendingTransactions, intervalMs);
}

export function stopTransactionPolling(): void {
  if (pollingInterval) {
    clearInterval(pollingInterval);
    pollingInterval = null;
  }
}

/** Polls one transaction until it is final or the attempts run out. */
export async function waitForTransactionConfirmation(
  txHash: string,
  maxAttempts = 60,
  intervalMs = 5000,
): Promise<'success' | 'failed' | 'timeout'> {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const status = await checkTransactionStatus(txHash).catch(() => 'pending' as const);
    if (status !== 'pending') return status;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  return 'timeout';
}
